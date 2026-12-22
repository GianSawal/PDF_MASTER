import logging
import time

from django.core.management.base import BaseCommand
from django.db import OperationalError, close_old_connections

from jobs import runner, services

log = logging.getLogger('jobs')


class Command(BaseCommand):
    help = 'Processes waiting jobs, and deletes expired files. Start more than one to run jobs side by side.'

    def handle(self, **options):
        log.info('Worker started')
        tidied = 0.0
        try:
            while True:
                try:
                    close_old_connections()
                    services.beat()
                    if time.monotonic() - tidied > 30 or not tidied:
                        services.recover_stale()
                        services.cleanup()
                        tidied = time.monotonic()
                    job = services.claim()
                    if job:
                        runner.run(job)
                    else:
                        time.sleep(1)
                except OperationalError:
                    log.exception('Database not reachable; trying again in 5 s')
                    time.sleep(5)
        except KeyboardInterrupt:
            log.info('Worker stopped')
