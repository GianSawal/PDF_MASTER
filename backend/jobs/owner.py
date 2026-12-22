"""Who owns a job: an unguessable cookie set on the first upload. There are no accounts."""
import hashlib
import secrets

from django.conf import settings

COOKIE = 'pdf_owner'


def token_of(request):
    """The browser's token, or None."""
    return request.get_signed_cookie(COOKIE, default=None)


def new_token():
    return secrets.token_urlsafe(32)


def owner_id(token):
    return hashlib.sha256(token.encode()).hexdigest() if token else ''


def remember(response, token):
    response.set_signed_cookie(COOKIE, token, max_age=30 * 86400, path='/api/', httponly=True, samesite='Strict', secure=settings.HTTPS)
