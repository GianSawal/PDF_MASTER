import mimetypes

from django.conf import settings
from django.http import Http404, HttpResponse
from django.urls import include, path, re_path
from django.views.decorators.http import require_safe
from django.views.static import serve

# Set here because Windows programs can change them in the registry, and browsers refuse scripts with a wrong type.
for kind, ends in {'text/javascript': ('.js', '.mjs'), 'text/css': ('.css',), 'application/wasm': ('.wasm',), 'image/svg+xml': ('.svg',), 'font/woff2': ('.woff2',), 'font/ttf': ('.ttf',)}.items():
    for end in ends:
        mimetypes.add_type(kind, end)


@require_safe
def app(request, path):
    """The built app (frontend/dist). Tool addresses such as /merge all open index.html."""
    if not (settings.APP_DIR / 'index.html').is_file():
        return HttpResponse('The app has not been built yet. Run "npm run build" in the frontend folder.', status=503, content_type='text/plain')
    try:
        response = serve(request, path, document_root=settings.APP_DIR)
    except Http404:
        if path.startswith(('assets/', 'pdfjs/')):
            raise
        path, response = 'index.html', serve(request, 'index.html', document_root=settings.APP_DIR)
    # Files in assets/ have a new name whenever they change.
    response['Cache-Control'] = 'public, max-age=31536000, immutable' if path.startswith('assets/') else 'no-cache'
    return response


urlpatterns = [path('api/v1/', include('jobs.urls')), re_path(r'^(?!api(?:/|$))(?P<path>.*)$', app)]
handler404 = 'jobs.errors.not_found'
handler500 = 'jobs.errors.server_error'
