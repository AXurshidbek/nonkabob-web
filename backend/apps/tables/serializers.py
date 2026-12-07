from django.conf import settings
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.core.serializers_base import TenantPrimaryKeyRelatedField, TranslationsField

from .models import DiningArea, Reservation, Table, TableSession


class DiningAreaSerializer(serializers.ModelSerializer):
    name_translations = TranslationsField(required=False)
    table_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = DiningArea
        fields = ["id", "name", "name_translations", "sort_order", "is_active", "branch", "table_count"]


class ActiveSessionSerializer(serializers.ModelSerializer):
    order_count = serializers.SerializerMethodField()
    total = serializers.SerializerMethodField()
    balance_due = serializers.SerializerMethodField()

    class Meta:
        model = TableSession
        fields = ["id", "opened_at", "guests_count", "order_count", "total", "balance_due"]

    def _bill(self, obj):
        return next((b for b in obj.bills.all() if b.status != "void"), None)

    def get_order_count(self, obj) -> int:
        return sum(1 for o in obj.orders.all() if o.status not in ("cancelled",))

    def get_total(self, obj) -> str:
        bill = self._bill(obj)
        return str(bill.total) if bill else "0"

    def get_balance_due(self, obj) -> str:
        bill = self._bill(obj)
        return str(bill.balance_due) if bill else "0"


class TableSerializer(serializers.ModelSerializer):
    area = TenantPrimaryKeyRelatedField(queryset=DiningArea.objects.all())
    area_name = serializers.CharField(source="area.name", read_only=True)
    active_session = serializers.SerializerMethodField()
    qr = serializers.SerializerMethodField()
    merged_into_number = serializers.CharField(source="merged_into.number", read_only=True, default=None)

    class Meta:
        model = Table
        fields = ["id", "area", "area_name", "number", "seats", "status", "is_active", "sort_order", "merged_into",
                  "merged_into_number", "active_session", "qr"]
        read_only_fields = ["merged_into"]

    @extend_schema_field(ActiveSessionSerializer(allow_null=True))
    def get_active_session(self, obj):
        session = next((s for s in obj.sessions.all() if s.status == "open"), None)
        return ActiveSessionSerializer(session).data if session else None

    @extend_schema_field(OpenApiTypes.OBJECT)
    def get_qr(self, obj):
        qr = next((q for q in obj.qr_codes.all() if q.is_active), None)
        if not qr:
            return None
        return {"token": qr.token, "url": f"{settings.PUBLIC_APP_URL}/qr/{qr.token}", "created_at": qr.created_at}

    def validate_number(self, value):
        qs = Table.objects.filter(restaurant=self.context["restaurant"], number=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A table with this number already exists.")
        return value


class TableStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=[Table.Status.AVAILABLE, Table.Status.RESERVED, Table.Status.CLEANING])


class TableTargetSerializer(serializers.Serializer):
    table = TenantPrimaryKeyRelatedField(queryset=Table.objects.all())


class ReservationSerializer(serializers.ModelSerializer):
    table = TenantPrimaryKeyRelatedField(queryset=Table.objects.all(), allow_null=True, required=False)
    table_number = serializers.CharField(source="table.number", read_only=True, default=None)

    class Meta:
        model = Reservation
        fields = ["id", "table", "table_number", "customer_name", "customer_phone", "party_size", "reserved_for",
                  "duration_minutes", "status", "note", "created_at"]
