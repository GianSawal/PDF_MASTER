import json
from pathlib import PurePath

from django.conf import settings
from django.http import FileResponse
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import owner, services
from .models import Job
from .serializers import JobOut, NewJob, PasswordWork, TextWork


class Private(APIView):
    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'private, no-store'
        return response

    @property
    def owner(self):
        return owner.owner_id(owner.token_of(self.request))


class Info(Private):
    """Shown to people before they upload anything."""

    def get(self, request):
        return Response({'kinds': services.kinds(), 'max_file_bytes': settings.MAX_FILE_BYTES, 'retention_hours': settings.RETENTION_HOURS, 'worker': services.worker_alive()})


class Upload(Private):
    parser_classes = [MultiPartParser]
    throttle_scope = 'upload'

    def get_throttles(self):
        return [ScopedRateThrottle()] if self.request.method == 'POST' else []

    def fields(self, *names):
        if int(self.request.META.get('CONTENT_LENGTH') or 0) > settings.MAX_FILE_BYTES + 100_000:
            raise services.too_large()  # before the body is read
        return {name: self.request.data[name] for name in names if name in self.request.data}


class AtOnce(Upload):
    """Answers with the result itself. Nothing is stored."""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if 'X-Toolkit' not in request.headers:  # a custom header stops other sites from posting here
            raise services.JobError(403, 'forbidden', 'The X-Toolkit header is missing.')

    def answer(self, kind, file, secret, content_type='application/pdf'):
        path, message = services.now(kind, file, secret)
        response = FileResponse(open(path, 'rb'), as_attachment=True, filename='output', content_type=content_type)
        response._resource_closers.append(lambda: services.remove(path.parent))  # once sent, or when the browser goes away
        if message:
            response['X-Notes'] = message
        return response


class Passwords(AtOnce):
    """Adds or removes a PDF's password."""

    def post(self, request):
        data = PasswordWork(data=self.fields('kind', 'file', 'password'))
        data.is_valid(raise_exception=True)
        data = data.validated_data
        return self.answer(data['kind'], data['file'], data['password'])


class Text(AtOnce):
    """Lists a PDF's lines of text, or with `changes` or `added`, answers with the new PDF and notes about each change."""

    throttle_scope = 'text'

    def post(self, request):
        data = TextWork(data=self.fields('file', 'changes', 'added'))
        data.is_valid(raise_exception=True)
        data = data.validated_data
        if 'changes' not in data and 'added' not in data:
            return self.answer('read-text', data['file'], '', 'application/json')
        return self.answer('edit-text', data['file'], json.dumps({name: data.get(name, []) for name in ('changes', 'added')}))


class Jobs(Upload):
    def get(self, request):
        return Response(JobOut(Job.objects.filter(owner=self.owner).order_by('-created_at')[:50], many=True).data)

    def post(self, request):
        """Needs an Idempotency-Key header. Being a custom header, it also stops other sites from posting here."""
        data = NewJob(data=self.fields('kind', 'file', 'pages') | {'key': request.headers.get('Idempotency-Key')})
        data.is_valid(raise_exception=True)
        data = data.validated_data
        token = owner.token_of(request) or owner.new_token()
        job, created = services.create(owner.owner_id(token), data['key'], data['kind'], data['file'], data.get('pages', ''))
        response = Response(JobOut(job).data, status=201 if created else 200)
        owner.remember(response, token)
        return response


class JobDetail(Private):
    def get(self, request, job_id):
        return Response(JobOut(services.owned(self.owner, job_id)).data)

    def delete(self, request, job_id):
        """Cancels the job, or deletes its files if it has ended."""
        return Response(JobOut(services.discard(services.owned(self.owner, job_id))).data)


class Download(Private):
    def get(self, request, job_id):
        job = services.owned(self.owner, job_id)
        path = services.result_of(job)
        try:
            file = open(path, 'rb')
        except FileNotFoundError:  # deleted a moment ago
            raise services.gone() from None
        return FileResponse(file, as_attachment=True, filename=f"{PurePath(job.input_name).stem}{ {Job.Kind.OCR: '_searchable', Job.Kind.OFFICE: ''}.get(job.kind, '_compressed') }.pdf", content_type='application/pdf')
