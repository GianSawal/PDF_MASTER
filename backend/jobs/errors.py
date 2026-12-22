"""One error shape everywhere: {"error": {"code": ..., "message": ...}}. Details go to the log, not the client."""
import logging

from django.http import JsonResponse
from rest_framework import status
from rest_framework.exceptions import APIException, Throttled, ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler

log = logging.getLogger('jobs')


class JobError(APIException):
    def __init__(self, status_code, code, message):
        super().__init__(message, code)
        self.status_code = status_code


def body(code, message):
    return {'error': {'code': code, 'message': message}}


def handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        log.exception('Unhandled error')
        return Response(body('server_error', 'Something went wrong on the server. Try again.'), status.HTTP_500_INTERNAL_SERVER_ERROR)
    if isinstance(exc, ValidationError):
        response.data = body('invalid', 'The request is not valid.') | {'fields': exc.get_full_details()}
        response.status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    elif isinstance(exc, Throttled):
        response.data = body('throttled', f'Too many files in one minute. Try again in {round(exc.wait or 0) + 1} seconds.')
    else:
        detail = getattr(exc, 'detail', 'Not found.')
        response.data = body(getattr(detail, 'code', 'not_found'), str(detail))
    return response


def not_found(request, exception):
    return JsonResponse(body('not_found', 'Not found.'), status=404)


def server_error(request):
    return JsonResponse(body('server_error', 'Something went wrong on the server. Try again.'), status=500)
