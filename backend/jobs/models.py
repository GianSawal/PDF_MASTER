import uuid

from django.db import models


class Job(models.Model):
    class State(models.TextChoices):
        QUEUED = 'queued'
        RUNNING = 'running'
        SUCCEEDED = 'succeeded'
        FAILED = 'failed'
        CANCELLED = 'cancelled'
        EXPIRED = 'expired'

    class Kind(models.TextChoices):
        COMPRESS = 'compress'  # lossless
        SHRINK = 'shrink'  # lower picture quality
        OCR = 'ocr'  # makes scanned pages searchable
        OFFICE = 'office'  # Word, Excel or PowerPoint to PDF

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.CharField(max_length=64)  # SHA-256 of the browser's cookie
    idempotency_key = models.CharField(max_length=64)
    kind = models.CharField(max_length=20, choices=Kind)
    pages = models.CharField(max_length=1000, blank=True)  # OCR only: 1-3,5; empty for all
    state = models.CharField(max_length=10, choices=State, default=State.QUEUED)
    cancel_requested = models.BooleanField(default=False)
    progress = models.PositiveSmallIntegerField(null=True)  # percent, when known
    attempts = models.PositiveSmallIntegerField(default=0)
    input_name = models.CharField(max_length=150)  # blanked when the files are deleted
    input_size = models.PositiveBigIntegerField()
    output_size = models.PositiveBigIntegerField(null=True)
    message = models.CharField(max_length=300, blank=True)  # shown to the user
    files_deleted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    heartbeat_at = models.DateTimeField(null=True)
    finished_at = models.DateTimeField(null=True)
    expires_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['owner', 'idempotency_key'], name='one_job_per_key')]
        indexes = [
            models.Index(fields=['state', 'created_at'], name='job_queue'),
            models.Index(fields=['owner', 'created_at'], name='job_owner'),
            models.Index(fields=['files_deleted', 'expires_at'], name='job_cleanup'),
        ]
