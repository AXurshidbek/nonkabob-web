from django.urls import path
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView

from . import views

router = DefaultRouter()
router.register("staff/roles", views.RoleViewSet, basename="role")
router.register("staff/employees", views.EmployeeViewSet, basename="employee")

urlpatterns = [
    path("auth/login/", views.LoginView.as_view(), name="login"),
    path("auth/refresh/", TokenRefreshView.as_view(), name="token-refresh"),
    path("auth/logout/", views.LogoutView.as_view(), name="logout"),
    path("auth/me/", views.MeView.as_view(), name="me"),
    path("staff/permission-catalog/", views.PermissionCatalogView.as_view(), name="permission-catalog"),
    *router.urls,
]
