"""Runs one claimed job in a separate process with time and memory limits."""
import json
import logging
import os
import subprocess
import sys
import time
from pathlib import Path

import psutil
from django.conf import settings

from . import services
from .models import Job

log = logging.getLogger('jobs')
FAILED = "The file couldn't be processed. It may be damaged or too complex."


def stop(process):
    try:
        tree = [*psutil.Process(process.pid).children(recursive=True), psutil.Process(process.pid)]
    except psutil.NoSuchProcess:
        tree = []
    for p in tree:
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass
    process.wait()


def memory(process):
    try:
        root = psutil.Process(process.pid)
        return sum(p.memory_info().rss for p in [root, *root.children(recursive=True)])
    except psutil.NoSuchProcess:
        return 0


def progress(folder):
    try:
        return int((folder / 'progress').read_text())
    except (OSError, ValueError):  # not known yet, or being written right now
        return None


def launch(kind, source, output, result, pages='', secret=None):
    """Starts processors.py in the folder of `output`. `secret` goes through a pipe: command lines can be seen by other programs."""
    folder = output.parent
    # Only what the programs need: no database password or secret key. Temporary files go in the job's folder, so they are deleted with it.
    env = {k: os.environ[k] for k in ('SYSTEMROOT', 'PATH') if k in os.environ} | dict.fromkeys(('TEMP', 'TMP', 'USERPROFILE'), str(folder)) | {'TESSDATA_PREFIX': str(settings.TESSDATA_DIR)}
    if settings.SOFFICE:
        env['SOFFICE'] = settings.SOFFICE
    if settings.TESSERACT:
        env['PATH'] = f"{Path(settings.TESSERACT).parent}{os.pathsep}{env.get('PATH', '')}"
    args = [sys.executable, '-I', str(Path(__file__).with_name('processors.py')), kind, str(source), str(output), str(result), pages]
    process = subprocess.Popen(args, cwd=folder, env=env, stdin=subprocess.DEVNULL if secret is None else subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if secret is not None:
        try:
            with process.stdin as pipe:
                pipe.write(secret.encode())
        except OSError:  # it ended already; its exit code tells
            pass
    return process


def over_limit(process, kind, started):
    # ponytail: checked every 0.2 s, so a job can briefly pass the limits; run the worker in a container for hard limits and no network.
    if time.monotonic() - started > settings.JOB_SECONDS[kind]:
        return 'This file took too long to process.'
    if memory(process) > settings.JOB_MEMORY_BYTES:
        return 'This file needs more memory than the server allows.'
    return None


def outcome(process, result, name):
    """(worked, message) of a process that ended."""
    if process.returncode != 0:
        log.error('%s: processor ended with code %s', name, process.returncode)
        return False, FAILED
    out = json.loads(result.read_text(encoding='utf-8'))
    if 'error' in out:
        log.error('%s: %s', name, out['error'])
    return out['ok'], out['message'] if out['ok'] else out['message'] or FAILED


def run(job):
    result = services.folder(job.id) / f'result-{job.attempts}.json'
    output = services.output_path(job)
    process = launch(job.kind, services.input_path(job), output, result, job.pages)
    started = beat = time.monotonic()
    try:
        while process.poll() is None:
            time.sleep(0.2)
            problem = over_limit(process, job.kind, started)
            if problem:
                stop(process)
                return services.finish(job, Job.State.FAILED, problem)
            if time.monotonic() - beat > 1:
                beat = time.monotonic()
                if not services.keep_going(job, progress(output.parent)):
                    stop(process)
                    return services.finish(job, Job.State.CANCELLED)
        ok, message = outcome(process, result, f'Job {job.id}')
        if ok:
            services.finish(job, Job.State.SUCCEEDED, message, output.stat().st_size)
        else:
            services.finish(job, Job.State.FAILED, message)
    except Exception:
        log.exception('Job %s: worker error', job.id)
        services.finish(job, Job.State.FAILED, FAILED)
    finally:
        if process.poll() is None:  # the worker itself is being stopped
            stop(process)


def run_now(kind, source, output, secret):
    """For work with a password or with someone's words: no job record, so nothing about it reaches the database. Returns (worked, message)."""
    result = output.with_name('result.json')
    process = launch(kind, source, output, result, secret=secret)
    started = time.monotonic()
    try:
        while process.poll() is None:
            time.sleep(0.05)
            problem = over_limit(process, kind, started)
            if problem:
                return False, problem
        return outcome(process, result, kind)
    finally:
        if process.poll() is None:
            stop(process)
