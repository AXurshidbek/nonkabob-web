from django.contrib.auth import authenticate
from django.db import transaction
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.core.access import access_summary, enabled_module_codes, is_owner
from apps.core.exceptions import BusinessRuleError
from apps.core.models import Module
from apps.core.tenancy import resolve_employee
from apps.core.viewsets import TenantModelViewSet, TenantScopedMixin

from . import services
from .models import Employee, Role
from .serializers import (
    EmployeeCreateSerializer,
    EmployeeSerializer,
    EmployeeUpdateSerializer,
    LoginSerializer,
    OverridesSerializer,
    RolePermissionsSerializer,
    RoleSerializer,
    UserSerializer,
)


def session_payload(request) -> dict:
    user = request.user
    memberships = Employee.objects.select_related("restaurant").filter(user=user, is_active=True,
                                                                       restaurant__is_active=True)
    payload = {
        "user": UserSerializer(user).data,
        "restaurants": [{"slug": e.restaurant.slug, "name": e.restaurant.name} for e in memberships],
        "employee": None,
    }
    try:
        employee = resolve_employee(request)
    except Exception:
        return payload
    r = employee.restaurant
    s = r.settings
    payload.update({
        "employee": {"id": employee.id, "position": employee.position,
                     "roles": [role.name for role in employee.roles.all()], "is_owner": is_owner(employee)},
        "restaurant": {
            "id": r.id, "slug": r.slug, "name": r.name, "logo": r.logo.url if r.logo else None,
            "primary_color": r.primary_color, "accent_color": r.accent_color,
            "branch": employee.branch.name if employee.branch else None,
            "currency": s.currency, "currency_decimals": s.currency_decimals,
            "service_charge_rate": str(s.service_charge_rate), "tax_rate": str(s.tax_rate),
            "service_charge_dine_in_only": s.service_charge_dine_in_only,
            "default_delivery_fee": str(s.default_delivery_fee),
            "order_prefix": s.order_number_prefix,
            "tax_inclusive": s.tax_inclusive, "enabled_languages": s.enabled_languages,
        },
        "modules": sorted(enabled_module_codes(r)),
        "permissions": access_summary(employee),
    })
    return payload


class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    @extend_schema(request=LoginSerializer, responses={200: dict})
    def post(self, request):
        ser = LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = authenticate(request, username=ser.validated_data["username"],
                            password=ser.validated_data["password"])
        if user is None or not user.is_active:
            return Response({"error": {"code": "invalid_credentials", "message": "Invalid username or password.",
                                       "details": {}}}, status=status.HTTP_401_UNAUTHORIZED)
        refresh = RefreshToken.for_user(user)
        request.user = user
        return Response({"access": str(refresh.access_token), "refresh": str(refresh),
                         "session": session_payload(request)})


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        try:
            RefreshToken(request.data.get("refresh", "")).blacklist()
        except TokenError:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(session_payload(request))

    @extend_schema(responses=OpenApiTypes.OBJECT, request=UserSerializer)
    def patch(self, request):
        ser = UserSerializer(request.user, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(session_payload(request))


class PermissionCatalogView(TenantScopedMixin, APIView):
    module_code = "staff"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        enabled = enabled_module_codes(request.restaurant)
        return Response([
            {"code": m.code, "name": m.name, "actions": m.actions, "is_core": m.is_core,
             "is_enabled": m.code in enabled}
            for m in Module.objects.all()
        ])


class RoleViewSet(TenantModelViewSet):
    module_code = "staff"
    serializer_class = RoleSerializer
    queryset = Role.objects.all()
    search_fields = ["name", "code"]
    action_permissions = {"permissions": "update"}

    def perform_destroy(self, instance):
        if instance.is_system:
            raise BusinessRuleError("Default roles cannot be deleted.", code="system_role")
        if instance.employees.exists():
            raise BusinessRuleError("Role is assigned to employees.", code="role_in_use")
        super().perform_destroy(instance)

    def perform_update(self, serializer):
        if serializer.instance.is_owner:
            raise BusinessRuleError("The Owner role cannot be edited.", code="owner_role_locked")
        super().perform_update(serializer)

    @extend_schema(request=RolePermissionsSerializer, responses=RoleSerializer)
    @action(detail=True, methods=["put"])
    def permissions(self, request, pk=None):
        role = self.get_object()
        ser = RolePermissionsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.set_role_permissions(role, set(ser.validated_data["permissions"]), actor=request.employee,
                                      request=request)
        return Response(RoleSerializer(role, context=self.get_serializer_context()).data)


class EmployeeViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "staff"
    serializer_class = EmployeeSerializer
    queryset = Employee.objects.select_related("user", "branch").prefetch_related("roles")
    search_fields = ["user__first_name", "user__last_name", "user__username", "phone", "position"]
    filterset_fields = ["is_active", "branch", "roles"]
    ordering_fields = ["created_at", "user__first_name"]
    action_permissions = {"activate": "update", "deactivate": "update", "overrides": "update",
                          "partial_update": "update", "create": "create"}

    @extend_schema(request=EmployeeCreateSerializer, responses=EmployeeSerializer)
    def create(self, request):
        ser = EmployeeCreateSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        employee = services.create_employee(
            request.restaurant, username=d["username"], password=d["password"], first_name=d["first_name"],
            last_name=d.get("last_name", ""), email=d.get("email", ""), phone=d.get("phone", ""),
            position=d.get("position", ""), branch=d.get("branch"), roles=d["role_ids"],
            actor=request.employee, request=request,
        )
        return Response(EmployeeSerializer(employee, context=self.get_serializer_context()).data,
                        status=status.HTTP_201_CREATED)

    @extend_schema(request=EmployeeUpdateSerializer, responses=EmployeeSerializer)
    @transaction.atomic
    def partial_update(self, request, pk=None):
        employee = self.get_object()
        ser = EmployeeUpdateSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        user = employee.user
        for field in ("first_name", "last_name", "phone"):
            if field in d:
                setattr(user, field, d[field])
        if "email" in d:
            user.email = d["email"] or None
        user.save()
        for field in ("position", "phone", "branch"):
            if field in d:
                setattr(employee, field, d[field])
        employee.save()
        if "role_ids" in d:
            services.set_employee_roles(employee, d["role_ids"], actor=request.employee, request=request)
        return Response(EmployeeSerializer(employee, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"])
    def deactivate(self, request, pk=None):
        employee = services.set_active(self.get_object(), False, actor=request.employee, request=request)
        return Response(EmployeeSerializer(employee, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"])
    def activate(self, request, pk=None):
        employee = services.set_active(self.get_object(), True, actor=request.employee, request=request)
        return Response(EmployeeSerializer(employee, context=self.get_serializer_context()).data)

    @extend_schema(request=OverridesSerializer, responses=EmployeeSerializer)
    @action(detail=True, methods=["put"])
    def overrides(self, request, pk=None):
        employee = self.get_object()
        ser = OverridesSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.set_overrides(employee, ser.validated_data["overrides"], actor=request.employee, request=request)
        return Response(EmployeeSerializer(employee, context=self.get_serializer_context()).data)
