"""Job rules. Every state change is one conditional UPDATE, so a cancel and a finish can't both win."""
import logging
import os
import re
import shutil
import stat
import tempfile
import threading
import time
import uuid
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from .errors import JobError
from .models import Job

log = logging.getLogger('jobs')
S = Job.State
ACTIVE = [S.QUEUED, S.RUNNING]
PASSWORD_KINDS = ['protect', 'unlock']  # done at once, never queued: see now()
TEXT_KINDS = ['read-text', 'change-text']  # the same
at_once = threading.BoundedSemaphore(2)


def folder(job_id):
    return settings.DATA_DIR / 'jobs' / str(job_id)


def input_path(job):
    return folder(job.id) / 'input'


def output_path(job):
    # One name per attempt: a worker that was given up on can't overwrite the next one's result.
    return folder(job.id) / f'output-{job.attempts}.pdf'


def remove(path):
    """Deletes a folder. LibreOffice leaves read-only folders, which Windows refuses to delete until that is turned off."""

    def writable(function, name, _):
        os.chmod(name, stat.S_IWRITE)
        function(name)

    shutil.rmtree(path, onexc=writable)


def clean_name(name):
    return re.sub(r'[\x00-\x1f\\/:*?"<>|]', '_', name).strip()[-150:] or 'document.pdf'


# --- For the API ---


def kinds():
    """What this computer can do: some kinds need a separate program."""
    needs = {Job.Kind.OCR: settings.TESSERACT, Job.Kind.OFFICE: settings.SOFFICE}
    return [k for k in Job.Kind.values if needs.get(k, True)] + PASSWORD_KINDS + TEXT_KINDS


def create(owner, key, kind, upload, pages=''):
    """Returns (job, created). The same key from the same browser gives the same job, never a second one."""
    existing = Job.objects.filter(owner=owner, idempotency_key=key).first()
    if existing:
        return existing, False
    if kind not in kinds():
        raise JobError(503, 'not_installed', 'The program this needs is not installed on this computer.')
    if upload.size > settings.MAX_FILE_BYTES:
        raise too_large()
    start = upload.read(1024)
    if kind == Job.Kind.OFFICE:
        if start.startswith(b'\xd0\xcf\x11\xe0'):  # the old formats, and any file with a password
            raise JobError(422, 'old_or_locked', 'This file has a password or is in an older format (.doc, .xls, .ppt). Open it in Office, remove the password, and save it as .docx, .xlsx or .pptx.')
        if not start.startswith(b'PK\x03\x04'):
            raise JobError(422, 'not_office', "This file isn't a Word, Excel or PowerPoint file (.docx, .xlsx, .pptx).")
    elif b'%PDF-' not in start:
        raise JobError(422, 'not_pdf', "This file isn't a PDF.")
    if Job.objects.filter(owner=owner, state__in=ACTIVE).count() >= settings.MAX_ACTIVE_JOBS:
        raise JobError(429, 'too_many_jobs', f'You already have {settings.MAX_ACTIVE_JOBS} jobs in progress. Wait for one to finish.')
    if shutil.disk_usage(settings.DATA_DIR).free < settings.MIN_FREE_BYTES:
        raise storage_full()

    job = Job(
        id=uuid.uuid4(), owner=owner, idempotency_key=key, kind=kind, pages=pages, input_name=clean_name(upload.name), input_size=upload.size,
        expires_at=timezone.now() + timedelta(hours=settings.RETENTION_HOURS),
    )
    # The file first: a worker may pick up the record as soon as it exists.
    folder(job.id).mkdir(parents=True)
    try:
        upload.seek(0)
        with open(input_path(job), 'wb') as f:
            shutil.copyfileobj(upload, f, 1024 * 1024)
        with transaction.atomic():
            job.save(force_insert=True)
    except IntegrityError:  # the same request arrived twice at once
        shutil.rmtree(folder(job.id), ignore_errors=True)
        return Job.objects.get(owner=owner, idempotency_key=key), False
    except Exception:
        shutil.rmtree(folder(job.id), ignore_errors=True)
        raise
    log.info('Job %s queued (%s, %s bytes)', job.id, kind, job.input_size)
    return job, True


def now(kind, upload, secret):
    """
    Works on a PDF while the browser waits. Returns (the result's path, message); the caller deletes the path's folder.
    There is no job record: `secret` (a password or new words) exists only in memory, and nothing about the file reaches the database.
    """
    from . import runner

    if upload.size > settings.MAX_FILE_BYTES:
        raise too_large()
    if b'%PDF-' not in upload.read(1024):
        raise JobError(422, 'not_pdf', "This file isn't a PDF.")
    if shutil.disk_usage(settings.DATA_DIR).free < settings.MIN_FREE_BYTES:
        raise storage_full()
    if not at_once.acquire(timeout=60):
        raise JobError(503, 'busy', 'The service is busy. Try again in a moment.')
    # In uploads/, so cleanup() removes it if the program is stopped halfway.
    place = Path(tempfile.mkdtemp(dir=settings.DATA_DIR / 'uploads'))
    try:
        upload.seek(0)
        with open(place / 'input', 'wb') as f:
            shutil.copyfileobj(upload, f, 1024 * 1024)
        ok, message = runner.run_now(kind, place / 'input', place / 'output.pdf', secret)
        if not ok:
            raise JobError(422, 'refused', message)
        return place / 'output.pdf', message
    except BaseException:
        remove(place)
        raise
    finally:
        at_once.release()


def storage_full():
    log.error('Upload refused: disk almost full')
    return JobError(503, 'storage_full', 'The server has no room for new files right now. Try again later.')


def too_large():
    return JobError(413, 'too_large', f'This file is larger than the {settings.MAX_FILE_BYTES // 1024**2} MB limit.')


def gone():
    return JobError(410, 'expired', 'This file has been deleted from the server.')


def owned(owner, job_id):
    """404 for someone else's job too, so IDs can't be tested."""
    job = Job.objects.filter(id=job_id, owner=owner).first() if owner else None
    if not job:
        raise JobError(404, 'not_found', 'Job not found.')
    return job


def result_of(job):
    if job.files_deleted or job.expires_at <= timezone.now():
        raise gone()
    if job.state != S.SUCCEEDED:
        raise JobError(409, 'not_ready', 'This job has no file to download.')
    return output_path(job)


def discard(job):
    """Cancels the job if it is waiting or running; deletes its files as soon as nothing uses them."""
    now = timezone.now()
    Job.objects.filter(id=job.id, state=S.QUEUED).update(state=S.CANCELLED, finished_at=now)
    Job.objects.filter(id=job.id, state=S.RUNNING).update(cancel_requested=True)  # the worker stops it and deletes the files
    job.refresh_from_db()
    if job.state != S.RUNNING:
        # Expired from now on: no more downloads, and if a file is still in use, the next cleanup tries again.
        Job.objects.filter(id=job.id, expires_at__gt=now).update(expires_at=now)
        delete_files(job)
        job.refresh_from_db()
    return job


# --- For the worker ---


def beat():
    """Lets the app say that no worker is running, instead of waiting forever."""
    (settings.DATA_DIR / 'worker-alive').touch()


def worker_alive():
    try:
        return time.time() - (settings.DATA_DIR / 'worker-alive').stat().st_mtime < 15
    except FileNotFoundError:
        return False


def claim():
    """Takes the oldest waiting job. SKIP LOCKED lets several workers run without taking the same one."""
    with transaction.atomic():
        job = Job.objects.select_for_update(skip_locked=True).filter(state=S.QUEUED).order_by('created_at').first()
        if not job:
            return None
        job.state = S.RUNNING
        job.attempts += 1
        job.heartbeat_at = timezone.now()
        job.save(update_fields=['state', 'attempts', 'heartbeat_at'])
    return job


def mine(job):
    """This worker's own run; no longer matches once another worker took over."""
    return Job.objects.filter(id=job.id, state=S.RUNNING, attempts=job.attempts)


def keep_going(job, progress=None):
    """Heartbeat. False when the job was cancelled or given to another worker."""
    beat()
    return mine(job).filter(cancel_requested=False).update(heartbeat_at=timezone.now(), progress=progress) == 1


def finish(job, state, message='', output_size=None):
    """Records the outcome. If a cancel came first, the job ends as cancelled and the result is dropped."""
    now = timezone.now()
    done = mine(job).filter(cancel_requested=False).update(state=state, message=message, output_size=output_size, finished_at=now)
    if not done:
        mine(job).update(state=S.CANCELLED, finished_at=now)
    job.refresh_from_db()
    if job.state in (S.FAILED, S.CANCELLED):
        delete_files(job)
    log.info('Job %s: %s', job.id, job.state)


def delete_files(job):
    """Can be repeated: a file still in use stays on the list for the next cleanup."""
    try:
        if folder(job.id).exists():
            remove(folder(job.id))
    except OSError:
        log.warning('Job %s: files not deleted yet, will retry', job.id)
        return
    Job.objects.filter(id=job.id).update(files_deleted=True, input_name='')
    Job.objects.filter(id=job.id, state=S.SUCCEEDED).update(state=S.EXPIRED)


def recover_stale():
    """Jobs whose worker stopped: try again once, then fail."""
    stale = Job.objects.filter(state=S.RUNNING, heartbeat_at__lt=timezone.now() - timedelta(seconds=settings.STALE_SECONDS))
    now = timezone.now()
    stale.filter(cancel_requested=True).update(state=S.CANCELLED, finished_at=now)
    stale.filter(attempts__gte=settings.MAX_ATTEMPTS).update(state=S.FAILED, finished_at=now, message='The server was interrupted. Try again.')
    stale.update(state=S.QUEUED)


def cleanup():
    now = timezone.now()
    Job.objects.filter(state=S.QUEUED, expires_at__lte=now).update(state=S.EXPIRED, finished_at=now)
    ended = Job.objects.filter(files_deleted=False).exclude(state__in=ACTIVE)
    for job in [*ended.filter(expires_at__lte=now)[:500], *ended.filter(state__in=[S.FAILED, S.CANCELLED])[:500]]:
        delete_files(job)
    Job.objects.filter(files_deleted=True, created_at__lt=now - timedelta(days=settings.RECORD_DAYS)).delete()
    # Leftovers of uploads that were interrupted before their record was saved
    limit = (now - timedelta(hours=settings.RETENTION_HOURS)).timestamp()
    for place in ('jobs', 'uploads'):
        for path in (settings.DATA_DIR / place).glob('*'):
            try:
                if path.stat().st_mtime > limit or (place == 'jobs' and Job.objects.filter(id=path.name, files_deleted=False).exists()):
                    continue
                remove(path) if path.is_dir() else path.unlink()
            except (OSError, ValueError):
                log.warning('A leftover file could not be deleted yet')
