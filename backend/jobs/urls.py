from django.urls import path

from . import views

urlpatterns = [
    path('info/', views.Info.as_view()),
    path('passwords/', views.Passwords.as_view()),
    path('text/', views.Text.as_view()),
    path('jobs/', views.Jobs.as_view()),
    path('jobs/<uuid:job_id>/', views.JobDetail.as_view()),
    path('jobs/<uuid:job_id>/download/', views.Download.as_view()),
]
