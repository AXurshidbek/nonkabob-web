from django.db import transaction
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import audit
from .exceptions import BusinessRuleError
from .models import AuditLog, Branch, Domain, GalleryImage, Module, Notification, RestaurantModule, Subscription
from .permissions import IsTenantMember, ModulePermission
from .serializers import (
    AuditLogSerializer,
    BranchSerializer,
    DomainSerializer,
    GalleryImageSerializer,
    NotificationSerializer,
    RestaurantProfileSerializer,
    RestaurantSettingsSerializer,
)
from .viewsets import TenantModelViewSet, TenantScopedMixin


class RestaurantProfileView(TenantScopedMixin, APIView):
    module_code = "settings"
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(RestaurantProfileSerializer(request.restaurant).data)

    @extend_schema(request=RestaurantProfileSerializer, responses=RestaurantProfileSerializer)
    def patch(self, request):
        ser = RestaurantProfileSerializer(request.restaurant, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        before = audit.snapshot(request.restaurant)
        ser.save()
        audit.record(restaurant=request.restaurant, action="settings.profile", entity=request.restaurant,
                     request=request, changes=audit.diff(before, audit.snapshot(request.restaurant)))
        return Response(ser.data)


class RestaurantSettingsView(TenantScopedMixin, APIView):
    module_code = "settings"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(RestaurantSettingsSerializer(request.restaurant.settings).data)

    @extend_schema(request=RestaurantSettingsSerializer, responses=RestaurantSettingsSerializer)
    def patch(self, request):
        obj = request.restaurant.settings
        ser = RestaurantSettingsSerializer(obj, data=request.data, partial=True,
                                           context={"restaurant": request.restaurant})
        ser.is_valid(raise_exception=True)
        before = audit.snapshot(obj)
        ser.save()
        audit.record(restaurant=request.restaurant, action="settings.update", entity=obj, request=request,
                     changes=audit.diff(before, audit.snapshot(obj)))
        return Response(ser.data)


class ModulesView(TenantScopedMixin, APIView):
    module_code = "settings"

    def _payload(self, restaurant):
        state = dict(RestaurantModule.objects.filter(restaurant=restaurant).values_list("module_id", "is_enabled"))
        allowed = self._plan_modules(restaurant)
        return [
            {"code": m.code, "name": m.name, "is_core": m.is_core, "is_enabled": state.get(m.code, False),
             "in_plan": allowed is None or m.code in allowed or m.is_core}
            for m in Module.objects.all()
        ]

    @staticmethod
    def _plan_modules(restaurant):
        sub = Subscription.objects.filter(tenant=restaurant.tenant).exclude(status="cancelled").order_by(
            "-created_at").first()
        return set(sub.plan.module_codes) if sub else None

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(self._payload(request.restaurant))

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def put(self, request):
        changes = request.data.get("modules", request.data)
        if not isinstance(changes, dict):
            raise BusinessRuleError("Expected {module_code: bool}.", code="invalid_payload")
        modules = {m.code: m for m in Module.objects.all()}
        allowed = self._plan_modules(request.restaurant)
        for code, enabled in changes.items():
            module = modules.get(code)
            if module is None:
                raise BusinessRuleError(f"Unknown module {code}.", code="unknown_module")
            if module.is_core and not enabled:
                raise BusinessRuleError(f"{module.name} is a core module and cannot be disabled.", code="core_module")
            if enabled and allowed is not None and code not in allowed and not module.is_core:
                raise BusinessRuleError(f"{module.name} is not included in your plan.", code="not_in_plan")
            RestaurantModule.objects.update_or_create(restaurant=request.restaurant, module=module,
                                                      defaults={"is_enabled": bool(enabled)})
        audit.record(restaurant=request.restaurant, action="settings.modules", entity_type="RestaurantModule",
                     request=request, changes={k: bool(v) for k, v in changes.items()})
        return Response(self._payload(request.restaurant))


class BranchViewSet(TenantModelViewSet):
    module_code = "settings"
    serializer_class = BranchSerializer
    queryset = Branch.objects.order_by("-is_main", "name")
    action_permissions = {"create": "update", "destroy": "update"}


class DomainViewSet(TenantModelViewSet):
    module_code = "settings"
    serializer_class = DomainSerializer
    queryset = Domain.objects.order_by("-is_primary", "host")
    action_permissions = {"create": "update", "destroy": "update"}


class AuditLogViewSet(TenantScopedMixin, viewsets.ReadOnlyModelViewSet):
    module_code = "settings"
    serializer_class = AuditLogSerializer
    queryset = AuditLog.objects.select_related("user")
    filterset_fields = ["action", "entity_type", "user"]
    search_fields = ["summary", "action", "entity_type"]


class GalleryViewSet(TenantModelViewSet):
    module_code = "website"
    serializer_class = GalleryImageSerializer
    queryset = GalleryImage.objects.order_by("sort_order", "id")
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    action_permissions = {"create": "update", "destroy": "update"}


class NotificationViewSet(TenantScopedMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsTenantMember]
    serializer_class = NotificationSerializer
    queryset = Notification.objects.all()
    filterset_fields = ["module", "level"]

    def get_queryset(self):
        from django.db.models import Q

        from .access import access_summary

        allowed = set(access_summary(self.request.employee))
        qs = super().get_queryset().filter(Q(user__isnull=True) | Q(user=self.request.user))
        qs = qs.filter(Q(module="") | Q(module__in=allowed))
        if self.request.query_params.get("unread") == "1":
            qs = qs.filter(read_at__isnull=True)
        return qs

    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        n = self.get_object()
        n.read_at = n.read_at or timezone.now()
        n.save(update_fields=["read_at"])
        return Response(NotificationSerializer(n).data)

    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request):
        self.get_queryset().filter(read_at__isnull=True).update(read_at=timezone.now())
        return Response({"ok": True})


__all__ = ["ModulePermission"]
