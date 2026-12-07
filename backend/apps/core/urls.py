from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("settings/branches", views.BranchViewSet, basename="branch")
router.register("settings/domains", views.DomainViewSet, basename="domain")
router.register("settings/audit-logs", views.AuditLogViewSet, basename="audit-log")
router.register("website/gallery", views.GalleryViewSet, basename="gallery")
router.register("notifications", views.NotificationViewSet, basename="notification")

urlpatterns = [
    path("settings/restaurant/", views.RestaurantProfileView.as_view(), name="restaurant-profile"),
    path("settings/general/", views.RestaurantSettingsView.as_view(), name="restaurant-settings"),
    path("settings/modules/", views.ModulesView.as_view(), name="restaurant-modules"),
    *router.urls,
]
