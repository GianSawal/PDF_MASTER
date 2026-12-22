import contextlib
import io
import json
import shutil
import stat
import subprocess
import tempfile
import threading
import time
import uuid
from datetime import timedelta
from difflib import SequenceMatcher
from pathlib import Path
from unittest import mock, skipUnless

import pikepdf
import pypdfium2
from django.conf import settings
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client, TransactionTestCase, override_settings
from django.utils import timezone
from pdfminer.high_level import extract_text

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

    def upload(self, data=None, key=None, client=None, name='Memo ñ.pdf', kind='compress', extra={}, **headers):
        file = SimpleUploadedFile(name, pdf() if data is None else data, 'application/pdf')
        headers = {'Idempotency-Key': key or str(uuid.uuid4())} | headers
        return (client or self.client).post('/api/v1/jobs/', {'kind': kind, 'file': file, **extra}, headers=headers)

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
        self.assertEqual(self.client.get('/api/v1/info/').json(), {'kinds': services.kinds(), 'max_file_bytes': 200 * 1024 * 1024, 'retention_hours': 24, 'worker': False})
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
        self.assertIn('Too many files in one minute', self.upload().json()['error']['message'])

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


def scan_font():
    import ocrmypdf
    from PIL import ImageFont

    return ImageFont.truetype(Path(ocrmypdf.__file__).parent / 'data' / 'NotoSans-Regular.ttf', 40)


def scan_pdf(*pages):
    """Pictures of text, like a scanner makes. None: a page with real text. Pages are A4 at 200 DPI."""
    from PIL import Image, ImageDraw

    font = scan_font()
    doc = pikepdf.new()
    for text in pages:
        page = doc.add_blank_page(page_size=(595, 842))
        if text is None:
            page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F=pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica)))
            page.Contents = doc.make_stream(b'BT /F 12 Tf 72 700 Td (Typed on a computer) Tj ET')
            continue
        image = Image.new('L', (1654, 2339), 255)
        ImageDraw.Draw(image).multiline_text((150, 200), text, 20, font, spacing=20)
        page.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(I=doc.make_stream(
            image.tobytes(), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=1654, Height=2339, ColorSpace=pikepdf.Name.DeviceGray, BitsPerComponent=8)))
        page.Contents = doc.make_stream(b'q 595 0 0 842 0 0 cm /I Do Q')
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


ENGLISH = 'The Regional Director approved the request\nof Maria Peña on 15 January 2027.'
FILIPINO = 'Ipinababatid sa lahat ng kawani ang pulong\nsa lungsod ng Parañaque sa ika-siyam ng umaga.'


@skipUnless(settings.TESSERACT, 'Tesseract is not installed')
class Ocr(Base):
    def upload(self, data=None, pages=None, kind='ocr', **kw):
        return super().upload(data, kind=kind, extra={} if pages is None else {'pages': pages}, **kw)

    def ocr(self, *scan, pages=None):
        self.queued(data=scan_pdf(*scan), pages=pages)
        return self.work()

    def text(self, job, page):
        return ' '.join(extract_text(services.output_path(job), page_numbers=[page]).split())

    def test_reads_scans_and_leaves_the_look_alone(self):
        data = scan_pdf(ENGLISH, None, FILIPINO, '')
        self.queued(data=data)
        job = self.work()
        self.assertEqual((job.state, job.message), (S.SUCCEEDED, 'Text recognized on 2 pages. 1 page already had text and stayed as before. No text was found on 1 page.'))
        for page, source, name in ((0, ENGLISH, 'Peña'), (2, FILIPINO, 'Parañaque')):  # recognition is never perfect
            self.assertGreater(SequenceMatcher(None, source.replace('\n', ' '), self.text(job, page), False).ratio(), 0.98)
            self.assertIn(name, self.text(job, page))
        self.assertEqual(self.text(job, 1), 'Typed on a computer')
        with contextlib.closing(pypdfium2.PdfDocument(data)) as a, contextlib.closing(pypdfium2.PdfDocument(services.output_path(job))) as b:
            for before, after in zip(a, b, strict=True):
                self.assertEqual(before.render().to_pil().tobytes(), after.render().to_pil().tobytes())
        self.assertEqual([p.name for p in services.folder(job.id).glob('ocrmypdf*')], [])
        with contextlib.closing(self.client.get(f'/api/v1/jobs/{job.id}/download/')) as r:
            self.assertIn('searchable', r['Content-Disposition'])

    def test_text_lands_on_the_words_on_rotated_and_cropped_pages(self):
        for turn in (0, 90, 180, 270):
            with pikepdf.open(io.BytesIO(scan_pdf(ENGLISH))) as doc:
                page = doc.pages[0]
                # The picture is stored turned, and /Rotate turns it back, as many scanners do.
                w, h = (595, 842) if turn % 180 == 0 else (842, 595)
                move = {0: '1 0 0 1 0 0', 90: f'0 1 -1 0 {w} 0', 180: f'-1 0 0 -1 {w} {h}', 270: f'0 -1 1 0 0 {h}'}[turn]
                page.MediaBox, page.CropBox, page.Rotate = [0, 0, w, h], [10, 20, w - 15, h - 25], turn
                page.Contents = doc.make_stream(f'q {move} cm 595 0 0 842 0 0 cm /I Do Q'.encode())
                data = io.BytesIO()
                doc.save(data)
            self.queued(data=data.getvalue())
            job = self.work()
            self.assertEqual(job.state, S.SUCCEEDED, turn)
            with contextlib.closing(pypdfium2.PdfDocument(services.output_path(job))) as out:
                page, text = out[0], out[0].get_textpage()
                self.assertIn('Regional Director', text.get_text_range())
                self.assertEqual((page.get_rotation(), page.get_cropbox()), (turn, (10, 20, w - 15, h - 25)))
                at = text.search('Director').get_next()
                boxes = [text.get_charbox(i) for i in range(at[0], at[0] + at[1])]
                left, bottom, right, top = min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)
                # The word in the picture (its text starts at 150, 200), in upright A4 points, then turned like the page
                before, box = scan_font().getlength('The Regional '), scan_font().getbbox('Director')
                x0, x1 = ((150 + before + x) * 595 / 1654 for x in (box[0], box[2]))
                y0, y1 = (842 - (200 + y) * 842 / 2339 for y in (box[3], box[1]))
                corner = {0: (x0, y0, x1, y1), 90: (w - y1, x0, w - y0, x1), 180: (w - x1, h - y1, w - x0, h - y0), 270: (y0, h - x1, y1, h - x0)}[turn]
                for got, expected in zip((left, bottom, right, top), corner, strict=True):
                    self.assertAlmostEqual(got, expected, delta=4, msg=f'{turn}: {(left, bottom, right, top)} instead of {corner}')

    def test_only_the_chosen_pages(self):
        job = self.ocr(ENGLISH, ENGLISH, ENGLISH, ENGLISH, pages='1-2,4')
        self.assertEqual(job.message, 'Text recognized on 3 pages.')
        self.assertEqual([bool(self.text(job, i)) for i in range(4)], [True, True, False, True])

    def test_nothing_to_do_or_wrong_pages(self):
        for scan, pages, text in [((None, None), None, 'already have text'), ((ENGLISH, None), '2', 'already have text'), (('',), None, 'No readable text'), ((ENGLISH,), '1,3', '“3” is not in this PDF, which has 1 page'), ((ENGLISH, ENGLISH), '2-1', '“2-1”')]:
            job = self.ocr(*scan, pages=pages)
            self.assertEqual(job.state, S.FAILED)
            self.assertIn(text, job.message)

    def test_refused_requests(self):
        for pages in ('a', '1;2', '1-', ' ', '1-2-3', '9' * 6, ','.join(['1'] * 600)):
            self.assertError(self.upload(scan_pdf(''), pages=pages), 422, 'invalid')
        self.assertError(self.upload(pages='1', kind='compress'), 422, 'invalid')
        with override_settings(TESSERACT=None):
            self.assertError(self.upload(), 503, 'not_installed')
            self.assertNotIn('ocr', self.client.get('/api/v1/info/').json()['kinds'])

    def test_progress_and_cancel_while_reading(self):
        job = self.queued(data=scan_pdf(*[ENGLISH] * 12))
        worker = threading.Thread(target=lambda: (runner.run(services.claim()), connection.close()))
        worker.start()
        url, seen = f'/api/v1/jobs/{job.id}/', set()
        while worker.is_alive() and not seen:
            seen |= {self.client.get(url).json()['progress']} - {None}
            time.sleep(0.1)
        self.assertTrue(seen and max(seen) < 100)
        self.client.delete(url)
        worker.join()
        job.refresh_from_db()
        self.assertEqual(job.state, S.CANCELLED)
        self.assertFalse(services.folder(job.id).exists())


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
        self.assertLessEqual(set(env), {'SYSTEMROOT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'TESSDATA_PREFIX', 'SOFFICE'})
        self.assertNotIn(settings.DATABASES['default']['PASSWORD'], json.dumps(env))

    def test_time_and_memory_limits(self):
        for limit, text in [({'JOB_SECONDS': {'compress': 0}}, 'too long'), ({'JOB_MEMORY_BYTES': 1}, 'memory')]:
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

    def test_a_failed_delete_is_retried_soon(self):
        job = self.queued()
        self.work()
        url = f'/api/v1/jobs/{job.id}/'
        with mock.patch('jobs.services.remove', side_effect=PermissionError), self.assertLogs('jobs', 'WARNING'):
            self.client.delete(url)
        self.assertTrue(services.folder(job.id).exists())
        self.assertError(self.client.get(url + 'download/'), 410, 'expired')
        locked = services.folder(job.id) / 'Documents'
        locked.mkdir()
        locked.chmod(stat.S_IREAD)
        services.cleanup()
        self.assertFalse(services.folder(job.id).exists())
        self.assertEqual(self.client.get(url).json()['state'], 'expired')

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
