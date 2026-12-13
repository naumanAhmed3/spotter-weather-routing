from django.urls import path

from planner.views import plan_view, status_view

urlpatterns = [
    path("api/status", status_view),
    path("api/plan", plan_view),
]

