from django.db import transaction
from rest_framework import viewsets

from . import audit
from .permissions import ModulePermission


class TenantScopedMixin:
    """Restricts querysets to `request.restaurant` and stamps it on create."""

    module_code: str = ""
    action_permissions: dict[str, str] = {}
    permission_classes = [ModulePermission]
    audit_enabled = True

    def get_queryset(self):
        return super().get_queryset().filter(restaurant=self.request.restaurant)

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["restaurant"] = getattr(self.request, "restaurant", None)
        ctx["employee"] = getattr(self.request, "employee", None)
        return ctx


class TenantModelViewSet(TenantScopedMixin, viewsets.ModelViewSet):
    def perform_create(self, serializer):
        with transaction.atomic():
            instance = serializer.save(restaurant=self.request.restaurant)
            if self.audit_enabled:
                audit.record(restaurant=self.request.restaurant, action="create", entity=instance,
                             request=self.request, summary=str(instance))

    def perform_update(self, serializer):
        with transaction.atomic():
            before = audit.snapshot(serializer.instance)
            instance = serializer.save()
            if self.audit_enabled:
                audit.record(restaurant=self.request.restaurant, action="update", entity=instance,
                             request=self.request, summary=str(instance),
                             changes=audit.diff(before, audit.snapshot(instance)))

    def perform_destroy(self, instance):
        with transaction.atomic():
            if self.audit_enabled:
                audit.record(restaurant=self.request.restaurant, action="delete", entity=instance,
                             request=self.request, summary=str(instance))
            instance.delete()


class TenantReadOnlyViewSet(TenantScopedMixin, viewsets.ReadOnlyModelViewSet):
    pass
