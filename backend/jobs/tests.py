import io
import json
import shutil
import subprocess
import tempfile
import threading
import uuid
from datetime import timedelta
from pathlib import Path
from unittest import mock

import pikepdf
from django.conf import settings
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client, TransactionTestCase, override_settings
from django.utils import timezone

from . import runner, services
from .models import Job

S = Job.State


def pdf(pages=2, padding=200_000, **save):
    """A PDF with badly packed content, so compressing helps."""
    doc = pikepdf.new()
    for _ in range(pages):
        page = doc.add_blank_page()
        page.Contents = doc.make_stream(b'% ' + b'x' * padding + b'\n')
    out = io.BytesIO()
    doc.save(out, compress_streams=False, **save)
    return out.getvalue()


# Real transactions: claiming and cancelling are about several connections at once.
class Base(TransactionTestCase):
    def setUp(self):
        cache.clear()  # upload limit counters
        self.dir = Path(tempfile.mkdtemp())
        (self.dir / 'uploads').mkdir()
        change = override_settings(DATA_DIR=self.dir, FILE_UPLOAD_TEMP_DIR=self.dir / 'uploads')
        change.enable()
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.addCleanup(change.disable)

    def upload(self, data=None, key=None, client=None, name='Memo ñ.pdf', kind='compress', **headers):
        file = SimpleUploadedFile(name, pdf() if data is None else data, 'application/pdf')
        headers = {'Idempotency-Key': key or str(uuid.uuid4())} | headers
        return (client or self.client).post('/api/v1/jobs/', {'kind': kind, 'file': file}, headers=headers)

    def queued(self, **kw):
        return Job.objects.get(id=self.upload(**kw).json()['id'])

    def work(self):
        job = services.claim()
        runner.run(job)
        job.refresh_from_db()
        return job

    def assertError(self, response, status, code):
        self.assertEqual((response.status_code, response.json()['error']['code']), (status, code))


class Api(Base):
    def test_info_says_how_long_files_are_kept(self):
        self.assertEqual(self.client.get('/api/v1/info/').json(), {'kinds': ['compress', 'shrink'], 'max_file_bytes': 200 * 1024 * 1024, 'retention_hours': 24, 'worker': False})
        services.beat()
        self.assertTrue(self.client.get('/api/v1/info/').json()['worker'])

    def test_upload_compress_download_delete(self):
        data = pdf()
        r = self.upload(data)
        self.assertEqual((r.status_code, r.json()['state'], r.json()['input_name']), (201, 'queued', 'Memo ñ.pdf'))
        cookie = r.cookies['pdf_owner']
        self.assertTrue(cookie['httponly'])
        self.assertEqual(cookie['samesite'], 'Strict')
        url = f"/api/v1/jobs/{r.json()['id']}/"
        self.assertError(self.client.get(url + 'download/'), 409, 'not_ready')

        self.work()
        job = self.client.get(url).json()
        self.assertEqual(job['state'], 'succeeded')
        self.assertLess(job['output_size'], len(data) / 10)
        r = self.client.get(url + 'download/')
        body = b''.join(r.streaming_content)
        r.close()
        self.assertIn('attachment', r['Content-Disposition'])
        self.assertIn('Memo', r['Content-Disposition'])
        self.assertEqual((r['Cache-Control'], r['X-Content-Type-Options']), ('private, no-store', 'nosniff'))
        with pikepdf.open(io.BytesIO(body)) as out:
            self.assertEqual(len(out.pages), 2)

        self.assertEqual(self.client.delete(url).json()['state'], 'expired')
        self.assertFalse(services.folder(job['id']).exists())
        self.assertError(self.client.get(url + 'download/'), 410, 'expired')
        self.assertEqual(self.client.get(url).json()['input_name'], '')

    def test_other_browsers_see_nothing(self):
        job = self.queued()
        self.work()
        for other in (Client(), Client(headers={'cookie': 'pdf_owner=forged'})):
            self.assertEqual(other.get('/api/v1/jobs/').json(), [])
            for call in (other.get, other.delete):
                self.assertError(call(f'/api/v1/jobs/{job.id}/'), 404, 'not_found')
            self.assertError(other.get(f'/api/v1/jobs/{job.id}/download/'), 404, 'not_found')
        self.assertEqual(len(self.client.get('/api/v1/jobs/').json()), 1)

    def test_bad_requests(self):
        self.assertError(self.upload(b'plain text'), 422, 'not_pdf')
        self.assertError(self.upload(b''), 422, 'invalid')
        self.assertError(self.upload(kind='format-disk'), 422, 'invalid')
        self.assertError(self.upload(key='short'), 422, 'invalid')
        self.assertError(self.client.post('/api/v1/jobs/', {'kind': 'compress'}), 422, 'invalid')
        self.assertError(self.client.get('/api/v1/nothing/'), 404, 'not_found')
        self.assertError(self.client.put('/api/v1/jobs/'), 405, 'method_not_allowed')
        self.assertEqual(Job.objects.count(), 0)
        self.assertFalse((self.dir / 'jobs').exists())

    def test_file_names_are_cleaned(self):
        self.assertEqual(services.clean_name('..\\..\\a/b:c\n.pdf'), '.._.._a_b_c_.pdf')
        self.assertEqual(services.clean_name('  '), 'document.pdf')
        self.assertLessEqual(len(services.clean_name('x' * 400 + '.pdf')), 150)

    def test_limits(self):
        with override_settings(MAX_FILE_BYTES=1000):
            self.assertError(self.upload(), 413, 'too_large')
        with override_settings(MIN_FREE_BYTES=1 << 60):
            self.assertError(self.upload(), 503, 'storage_full')
        with override_settings(MAX_ACTIVE_JOBS=1):
            self.assertEqual(self.upload().status_code, 201)
            self.assertError(self.upload(), 429, 'too_many_jobs')

    def test_too_many_uploads_are_slowed_down(self):
        codes = [self.upload(b'plain text').status_code for _ in range(31)]
        self.assertEqual((codes[29], codes[30]), (422, 429))

    def test_same_key_gives_the_same_job(self):
        first, second = self.upload(key='k' * 20), self.upload(key='k' * 20)
        self.assertEqual((first.status_code, second.status_code), (201, 200))
        self.assertEqual(first.json()['id'], second.json()['id'])
        self.assertEqual(self.upload(key='k' * 20, client=Client()).status_code, 201)  # another browser

    def test_same_key_at_the_same_moment(self):
        self.upload()  # gets the cookie
        results = []

        def go():
            client = Client()
            client.cookies = self.client.cookies.copy()
            results.append(self.upload(key='r' * 20, client=client).json()['id'])
            connection.close()

        threads = [threading.Thread(target=go) for _ in range(4)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(len(set(results)), 1)
        self.assertEqual(len(list((self.dir / 'jobs').iterdir())), 2)  # no leftover folders

    def test_errors_hide_details(self):
        self.client.raise_request_exception = False
        with mock.patch('jobs.services.owned', side_effect=RuntimeError('secret path')), self.assertLogs('jobs', 'ERROR'):
            r = self.client.get(f'/api/v1/jobs/{uuid.uuid4()}/')
        self.assertError(r, 500, 'server_error')
        self.assertNotIn(b'secret', r.content)


def picture_pdf():
    """A noisy 2400 × 3200 photo with transparency, a small icon, and a black-and-white scan, on an A4 page with text."""
    import os

    from PIL import Image

    doc = pikepdf.new()
    page = doc.add_blank_page(page_size=(595, 842))
    noise = Image.frombytes('RGB', (600, 800), os.urandom(600 * 800 * 3)).resize((2400, 3200))
    name = pikepdf.Name

    def image(data, size, space, bits=8, **more):
        return doc.make_stream(data, Type=name.XObject, Subtype=name.Image, Width=size[0], Height=size[1], ColorSpace=space, BitsPerComponent=bits, **more)

    mask = image(os.urandom(300 * 400), (300, 400), name.DeviceGray)
    page.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(
        Photo=image(noise.tobytes(), noise.size, name.DeviceRGB, SMask=mask),
        Icon=image(os.urandom(30 * 30 * 3), (30, 30), name.DeviceRGB),
        Scan=image(os.urandom(2480 // 8 * 3508), (2480, 3508), name.DeviceGray, 1),
    ))
    page.Contents = doc.make_stream(b'q 595 0 0 842 0 0 cm /Photo Do /Icon Do /Scan Do Q BT (Text) Tj ET')
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


class App(Base):
    def setUp(self):
        super().setUp()
        for name, text in {'index.html': 'the app', 'favicon.svg': '<svg/>', 'assets/a.js': '1', 'assets/w.mjs': '1', 'pdfjs/x.wasm': '1'}.items():
            (self.dir / 'dist' / name).parent.mkdir(parents=True, exist_ok=True)
            (self.dir / 'dist' / name).write_text(text)
        (self.dir / 'secret.txt').write_text('private')
        change = override_settings(APP_DIR=self.dir / 'dist')
        change.enable()
        self.addCleanup(change.disable)

    def get(self, path, **kw):
        r = self.client.get(path, **kw)
        return r, b''.join(r.streaming_content) if r.streaming else r.content

    def test_pages_and_files(self):
        for path in ('/', '/merge', '/apiary', '/a/b'):
            r, text = self.get(path)
            self.assertEqual((r.status_code, text, r['Cache-Control']), (200, b'the app', 'no-cache'), path)
            self.assertIn('text/html', r['Content-Type'])
        for path, kind in {'/assets/a.js': 'text/javascript', '/assets/w.mjs': 'text/javascript', '/pdfjs/x.wasm': 'application/wasm', '/favicon.svg': 'image/svg+xml'}.items():
            r, _ = self.get(path)
            self.assertEqual((r.status_code, r['Content-Type'].split(';')[0]), (200, kind), path)
        self.assertIn('immutable', self.get('/assets/a.js')[0]['Cache-Control'])

    def test_missing_files_and_api_addresses_are_not_the_app(self):
        for path in ('/assets/old.js', '/pdfjs/none', '/api', '/api/', '/api/v1/none/'):
            self.assertError(self.client.get(path), 404, 'not_found')
        self.assertEqual(self.client.post('/merge').status_code, 405)

    def test_nothing_outside_the_app_folder(self):
        for path in ('/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/assets/../../secret.txt'):
            self.assertNotIn(b'private', self.get(path)[1], path)

    def test_other_host_names_are_refused(self):
        for path in ('/', '/api/v1/info/'):
            self.assertEqual(self.client.get(path, headers={'Host': 'evil.example'}).status_code, 400)
            self.assertEqual(self.get(path, headers={'Host': '127.0.0.1:8321'})[0].status_code, 200)

    def test_not_built_yet(self):
        (self.dir / 'dist' / 'index.html').unlink()
        self.assertEqual(self.client.get('/').status_code, 503)


class Worker(Base):
    def test_smaller_file_reduces_only_photos(self):
        data = picture_pdf()
        self.queued(data=data, kind='shrink')
        job = self.work()
        self.assertEqual((job.state, job.message), (S.SUCCEEDED, ''))
        self.assertLess(job.output_size, len(data) / 2)
        with pikepdf.open(io.BytesIO(data)) as a, pikepdf.open(services.output_path(job)) as b:
            before, after = a.pages[0].Resources.XObject, b.pages[0].Resources.XObject
            self.assertEqual(max(after.Photo.Width, after.Photo.Height), round(842 / 72 * 150))
            self.assertAlmostEqual(after.Photo.Width / after.Photo.Height, 0.75, places=2)
            self.assertEqual(pikepdf.PdfImage(after.Photo).as_pil_image(apply_mask=False).mode, 'RGB')
            for old, new in [(before.Icon, after.Icon), (before.Scan, after.Scan), (before.Photo.SMask, after.Photo.SMask)]:
                self.assertEqual(old.read_bytes(), new.read_bytes())
            self.assertEqual(a.pages[0].Contents.read_bytes(), b.pages[0].Contents.read_bytes())

    def test_keep_quality_changes_no_picture(self):
        data = picture_pdf()
        self.queued(data=data)
        job = self.work()
        with pikepdf.open(io.BytesIO(data)) as a, pikepdf.open(services.output_path(job)) as b:
            for name in ('/Photo', '/Icon', '/Scan'):
                self.assertEqual(a.pages[0].Resources.XObject[name].read_bytes(), b.pages[0].Resources.XObject[name].read_bytes())

    def test_two_workers_never_take_the_same_job(self):
        jobs = {self.queued().id for _ in range(4)}
        taken, barrier = [], threading.Barrier(4)

        def go():
            barrier.wait()
            job = services.claim()
            taken.append(job and job.id)
            connection.close()

        threads = [threading.Thread(target=go) for _ in range(4)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        while job := services.claim():  # a worker may find every waiting job locked; it asks again
            taken.append(job.id)
        self.assertEqual(sorted(filter(None, taken)), sorted(jobs))

    def test_refused_files(self):
        for data, text in [
            (pdf(encryption=pikepdf.Encryption(owner='o', user='u')), 'password-protected'),
            (pdf(encryption=pikepdf.Encryption(owner='o', user='')), 'password-protected'),
            (b'%PDF-1.7\n' + b'garbage' * 50, 'damaged'),
        ]:
            self.queued(data=data)
            job = self.work()
            self.assertEqual(job.state, S.FAILED)
            self.assertIn(text, job.message)
            self.assertFalse(services.folder(job.id).exists())

    def test_a_small_file_never_grows(self):
        tiny = pdf(1, 0)
        self.queued(data=tiny)
        first = self.work()
        self.queued(data=services.output_path(first).read_bytes())
        job = self.work()
        self.assertEqual((job.state, job.output_size), (S.SUCCEEDED, job.input_size))
        self.assertIn('already', job.message)

    def test_the_processor_does_not_get_passwords(self):
        self.queued()
        with mock.patch('jobs.runner.subprocess.Popen', wraps=subprocess.Popen) as popen:
            self.work()
        env = popen.call_args.kwargs['env']
        self.assertLessEqual(set(env), {'SYSTEMROOT', 'PATH', 'TEMP', 'TMP'})
        self.assertNotIn(settings.DATABASES['default']['PASSWORD'], json.dumps(env))

    def test_time_and_memory_limits(self):
        for limit, text in [({'JOB_SECONDS': 0}, 'too long'), ({'JOB_MEMORY_BYTES': 1}, 'memory')]:
            self.queued()
            with override_settings(**limit):
                job = self.work()
            self.assertEqual(job.state, S.FAILED)
            self.assertIn(text, job.message)

    def test_cancel_waiting_and_running(self):
        job = self.queued()
        self.assertEqual(self.client.delete(f'/api/v1/jobs/{job.id}/').json()['state'], 'cancelled')
        self.assertFalse(services.folder(job.id).exists())
        self.assertIsNone(services.claim())

        job = self.queued()
        run = services.claim()
        r = self.client.delete(f'/api/v1/jobs/{job.id}/').json()
        self.assertEqual((r['state'], r['cancel_requested']), ('running', True))
        self.assertFalse(services.keep_going(run))
        services.finish(run, S.SUCCEEDED, output_size=1)  # finished just after the cancel: the cancel wins
        self.assertEqual(run.state, S.CANCELLED)
        self.assertFalse(services.folder(job.id).exists())

    def test_cancel_after_finish_keeps_the_outcome_and_deletes_the_file(self):
        self.queued()
        job = self.work()
        self.assertEqual(services.discard(job).state, S.EXPIRED)

    def test_lost_worker_is_retried_once_then_fails(self):
        self.queued()
        old = services.claim()
        lost = {'heartbeat_at': timezone.now() - timedelta(minutes=5)}
        Job.objects.update(**lost)
        services.recover_stale()
        new = services.claim()
        self.assertEqual(new.attempts, 2)
        self.assertFalse(services.keep_going(old))
        services.finish(old, S.SUCCEEDED, output_size=1)  # the old worker wakes up: ignored
        old.refresh_from_db()
        self.assertEqual(old.state, S.RUNNING)
        Job.objects.update(**lost)
        services.recover_stale()
        new.refresh_from_db()
        self.assertEqual(new.state, S.FAILED)

    def test_expiry_blocks_downloads_at_once_then_deletes(self):
        self.queued()
        job = self.work()
        Job.objects.update(expires_at=timezone.now())
        self.assertError(self.client.get(f'/api/v1/jobs/{job.id}/download/'), 410, 'expired')
        with mock.patch('jobs.services.shutil.rmtree', side_effect=PermissionError), self.assertLogs('jobs', 'WARNING'):
            services.cleanup()  # file in use: stays on the list
        job.refresh_from_db()
        self.assertFalse(job.files_deleted)
        services.cleanup()
        job.refresh_from_db()
        self.assertEqual((job.state, job.files_deleted, job.input_name), (S.EXPIRED, True, ''))
        self.assertFalse(services.folder(job.id).exists())
        Job.objects.update(created_at=timezone.now() - timedelta(days=31))
        services.cleanup()
        self.assertEqual(Job.objects.count(), 0)

    def test_interrupted_uploads_are_removed_but_live_jobs_kept(self):
        import os

        job = self.queued()
        orphan = self.dir / 'jobs' / str(uuid.uuid4())
        orphan.mkdir()
        old = (timezone.now() - timedelta(hours=30)).timestamp()
        for path in (orphan, services.folder(job.id)):
            os.utime(path, (old, old))
        services.cleanup()
        self.assertEqual([p.name for p in (self.dir / 'jobs').iterdir()], [str(job.id)])
