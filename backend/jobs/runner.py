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


def run(job):
    result = services.folder(job.id) / f'result-{job.attempts}.json'
    output = services.output_path(job)
    # Only what Python needs to start: no database password or secret key.
    env = {k: os.environ[k] for k in ('SYSTEMROOT', 'PATH', 'TEMP', 'TMP') if k in os.environ}
    args = [sys.executable, '-I', str(Path(__file__).with_name('processors.py')), job.kind, str(services.input_path(job)), str(output), str(result)]
    # ponytail: limits are checked every 0.2 s, so a job can briefly pass them; run the worker in a container for hard limits and no network.
    process = subprocess.Popen(args, cwd=services.folder(job.id), env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    started = beat = time.monotonic()
    try:
        while process.poll() is None:
            time.sleep(0.2)
            now = time.monotonic()
            if now - started > settings.JOB_SECONDS:
                stop(process)
                return services.finish(job, Job.State.FAILED, 'This file took too long to process.')
            if memory(process) > settings.JOB_MEMORY_BYTES:
                stop(process)
                return services.finish(job, Job.State.FAILED, 'This file needs more memory than the server allows.')
            if now - beat > 1:
                beat = now
                if not services.keep_going(job):
                    stop(process)
                    return services.finish(job, Job.State.CANCELLED)
        if process.returncode != 0:
            log.error('Job %s: processor ended with code %s', job.id, process.returncode)
            return services.finish(job, Job.State.FAILED, FAILED)
        outcome = json.loads(result.read_text(encoding='utf-8'))
        if outcome['ok']:
            services.finish(job, Job.State.SUCCEEDED, outcome['message'], output.stat().st_size)
        else:
            services.finish(job, Job.State.FAILED, outcome['message'])
    except Exception:
        log.exception('Job %s: worker error', job.id)
        services.finish(job, Job.State.FAILED, FAILED)
    finally:
        if process.poll() is None:  # the worker itself is being stopped
            stop(process)
