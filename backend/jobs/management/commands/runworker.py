import logging
import time

import psutil
from django.core.management.base import BaseCommand
from django.db import OperationalError, close_old_connections

from jobs import runner, services

log = logging.getLogger('jobs')


class Command(BaseCommand):
    help = 'Processes waiting jobs, and deletes expired files. Start more than one to run jobs side by side.'

    def add_arguments(self, parser):
        parser.add_argument('--parent', type=int, help='Stop when this process ends.')

    def handle(self, parent=None, **options):
        try:
            parent = parent and psutil.Process(parent)
        except psutil.NoSuchProcess:
            return
        log.info('Worker started')
        tidied = 0.0
        try:
            while not parent or parent.is_running():
                try:
                    close_old_connections()
                    if time.monotonic() - tidied > 30 or not tidied:
                        services.recover_stale()
                        services.cleanup()
                        tidied = time.monotonic()
                    job = services.claim()
                    services.beat()  # after a query that worked: without MySQL this worker can't take jobs
                    if job:
                        runner.run(job)
                    else:
                        time.sleep(1)
                except OperationalError as e:
                    log.warning('Database not reachable (error %s); trying again in 5 s', e.args[0])
                    time.sleep(5)
        except KeyboardInterrupt:
            log.info('Worker stopped')
