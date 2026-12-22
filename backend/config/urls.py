from django.urls import include, path

urlpatterns = [path('api/v1/', include('jobs.urls'))]
handler404 = 'jobs.errors.not_found'
handler500 = 'jobs.errors.server_error'
