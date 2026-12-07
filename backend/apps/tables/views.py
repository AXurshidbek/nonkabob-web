import io

import qrcode
from django.conf import settings
from django.db.models import Count, Prefetch
from django.http import HttpResponse
from drf_spectacular.utils import extend_schema
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.exceptions import BusinessRuleError
from apps.core.viewsets import TenantModelViewSet

from . import services
from .models import DiningArea, QRCode, Reservation, Table, TableSession
from .serializers import (
    DiningAreaSerializer,
    ReservationSerializer,
    TableSerializer,
    TableStatusSerializer,
    TableTargetSerializer,
)


class DiningAreaViewSet(TenantModelViewSet):
    module_code = "tables"
    serializer_class = DiningAreaSerializer
    queryset = DiningArea.objects.annotate(table_count=Count("tables"))
    pagination_class = None

    def perform_destroy(self, instance):
        if instance.tables.exists():
            raise BusinessRuleError("Area still has tables.", code="area_in_use")
        super().perform_destroy(instance)


class TableViewSet(TenantModelViewSet):
    module_code = "tables"
    serializer_class = TableSerializer
    pagination_class = None
    queryset = Table.objects.select_related("area", "merged_into").prefetch_related(
        Prefetch("sessions", queryset=TableSession.objects.filter(status="open").prefetch_related("bills", "orders")),
        Prefetch("qr_codes", queryset=QRCode.objects.filter(is_active=True)),
    )
    filterset_fields = ["area", "status", "is_active"]
    search_fields = ["number"]
    action_permissions = {
        "set_status": "update", "regenerate_qr": "update", "revoke_qr": "update", "qr_image": "read",
        "open_session": "pos.create", "transfer": "update", "merge": "update", "close_session": "pos.update",
    }

    def perform_create(self, serializer):
        super().perform_create(serializer)
        QRCode.objects.create(restaurant=self.request.restaurant, table=serializer.instance)

    def perform_destroy(self, instance):
        if instance.sessions.exists():
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            services.revoke_qr(instance, user=self.request.user)
            return
        super().perform_destroy(instance)

    def _open_session(self, table) -> TableSession:
        session = TableSession.objects.filter(table=table, status="open").first()
        if session is None:
            raise BusinessRuleError("Table has no open session.", code="no_session")
        return session

    def _respond(self, table):
        return Response(TableSerializer(self.get_queryset().get(pk=table.pk),
                                        context=self.get_serializer_context()).data)

    @extend_schema(request=TableStatusSerializer)
    @action(detail=True, methods=["post"], url_path="status")
    def set_status(self, request, pk=None):
        table = self.get_object()
        ser = TableStatusSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        if TableSession.objects.filter(table=table, status="open").exists():
            raise BusinessRuleError("Close the table session before changing status.", code="table_occupied")
        table.status = ser.validated_data["status"]
        table.save(update_fields=["status", "updated_at"])
        return self._respond(table)

    @action(detail=True, methods=["post"], url_path="regenerate-qr")
    def regenerate_qr(self, request, pk=None):
        services.regenerate_qr(self.get_object(), user=request.user)
        return self._respond(self.get_object())

    @action(detail=True, methods=["post"], url_path="revoke-qr")
    def revoke_qr(self, request, pk=None):
        services.revoke_qr(self.get_object(), user=request.user)
        return self._respond(self.get_object())

    @action(detail=True, methods=["get"], url_path="qr.png")
    def qr_image(self, request, pk=None):
        table = self.get_object()
        qr = QRCode.objects.filter(table=table, is_active=True).first()
        if qr is None:
            raise BusinessRuleError("Table has no active QR code.", code="no_qr")
        img = qrcode.make(f"{settings.PUBLIC_APP_URL}/qr/{qr.token}", box_size=10, border=2)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        resp = HttpResponse(buf.getvalue(), content_type="image/png")
        resp["Content-Disposition"] = f'inline; filename="table-{table.number}-qr.png"'
        return resp

    @action(detail=True, methods=["post"], url_path="open-session")
    def open_session(self, request, pk=None):
        guests = int(request.data.get("guests_count") or 0)
        services.open_session(self.get_object(), waiter=request.employee, guests_count=guests)
        return self._respond(self.get_object())

    @extend_schema(request=TableTargetSerializer)
    @action(detail=True, methods=["post"])
    def transfer(self, request, pk=None):
        ser = TableTargetSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        session = self._open_session(self.get_object())
        services.transfer_session(session, ser.validated_data["table"], user=request.user)
        return self._respond(ser.validated_data["table"])

    @extend_schema(request=TableTargetSerializer)
    @action(detail=True, methods=["post"])
    def merge(self, request, pk=None):
        """Merge this table's session INTO the target table's session."""
        ser = TableTargetSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        source = self._open_session(self.get_object())
        target = self._open_session(ser.validated_data["table"])
        services.merge_sessions(source, target, user=request.user)
        return self._respond(ser.validated_data["table"])

    @action(detail=True, methods=["post"], url_path="close-session")
    def close_session(self, request, pk=None):
        force = bool(request.data.get("force"))
        from apps.core.access import has_permission

        if force and not has_permission(request.employee, "tables", "delete"):
            raise BusinessRuleError("Forcing a close requires the tables.delete permission.", code="forbidden")
        services.close_session(self._open_session(self.get_object()), user=request.user, force=force)
        return self._respond(self.get_object())


class ReservationViewSet(TenantModelViewSet):
    module_code = "reservations"
    serializer_class = ReservationSerializer
    queryset = Reservation.objects.select_related("table")
    filterset_fields = {"status": ["exact"], "table": ["exact"], "reserved_for": ["date", "gte", "lte"]}
    search_fields = ["customer_name", "customer_phone"]
    ordering_fields = ["reserved_for", "created_at"]
