from decimal import Decimal

from rest_framework import serializers

from apps.accounts.models import Employee
from apps.core.serializers_base import TenantPrimaryKeyRelatedField
from apps.tables.models import Table

from .models import Customer, CustomerAddress, Delivery, KitchenTicket, Order, OrderItem, OrderStatusHistory


class OrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderItem
        fields = ["id", "product", "variant", "product_name", "variant_name", "unit_price", "addons", "addons_total",
                  "quantity", "line_total", "note", "station", "is_voided"]


class StatusHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source="changed_by.display_name", default=None, read_only=True)

    class Meta:
        model = OrderStatusHistory
        fields = ["from_status", "to_status", "changed_by_name", "note", "created_at"]


class DeliverySerializer(serializers.ModelSerializer):
    courier_name = serializers.CharField(source="courier.user.display_name", default=None, read_only=True)
    order_number = serializers.IntegerField(source="order.number", read_only=True)
    order_status = serializers.CharField(source="order.status", read_only=True)
    order_total = serializers.DecimalField(source="order.total", max_digits=14, decimal_places=2, read_only=True)
    customer_name = serializers.CharField(source="order.customer_name", read_only=True)
    customer_phone = serializers.CharField(source="order.customer_phone", read_only=True)

    class Meta:
        model = Delivery
        fields = ["id", "order", "order_number", "order_status", "order_total", "customer_name", "customer_phone",
                  "address", "address_details", "latitude", "longitude", "fee", "courier", "courier_name", "status",
                  "assigned_at", "picked_up_at", "delivered_at", "note", "created_at"]
        read_only_fields = fields


class TicketSerializer(serializers.ModelSerializer):
    class Meta:
        model = KitchenTicket
        fields = ["id", "station", "status", "started_at", "ready_at"]


class OrderListSerializer(serializers.ModelSerializer):
    table_number = serializers.CharField(source="table.number", default=None, read_only=True)
    items_summary = serializers.SerializerMethodField()
    item_count = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)
    bill_status = serializers.CharField(source="bill.status", default=None, read_only=True)

    class Meta:
        model = Order
        fields = ["id", "public_id", "number", "order_type", "source", "status", "is_priority", "table",
                  "table_number", "table_session", "customer_name", "customer_phone", "items_summary", "item_count",
                  "subtotal", "total", "bill", "bill_status", "created_by_name", "created_at", "updated_at"]

    def get_items_summary(self, obj) -> str:
        return ", ".join(f"{i.quantity}× {i.product_name}" for i in obj.items.all() if not i.is_voided)

    def get_item_count(self, obj) -> int:
        return sum(i.quantity for i in obj.items.all() if not i.is_voided)


class OrderDetailSerializer(OrderListSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    status_history = StatusHistorySerializer(many=True, read_only=True)
    delivery = DeliverySerializer(read_only=True)
    tickets = TicketSerializer(many=True, read_only=True)

    class Meta(OrderListSerializer.Meta):
        fields = OrderListSerializer.Meta.fields + [
            "items", "status_history", "delivery", "tickets", "note", "discount_percent", "discount_amount",
            "service_charge_amount", "tax_amount", "delivery_fee", "pickup_time", "cancel_reason", "accepted_at",
            "ready_at", "completed_at",
        ]


class ItemInputSerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    variant_id = serializers.IntegerField(required=False, allow_null=True)
    addon_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    quantity = serializers.IntegerField(min_value=1, max_value=999)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class CustomerInputSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")


class DeliveryInputSerializer(serializers.Serializer):
    address = serializers.CharField(max_length=255)
    address_details = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    fee = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True, min_value=0)
    courier_id = serializers.IntegerField(required=False, allow_null=True)
    latitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False, allow_null=True)
    longitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False, allow_null=True)


class OrderCreateSerializer(serializers.Serializer):
    order_type = serializers.ChoiceField(choices=["dine_in", "takeaway", "delivery"])
    source = serializers.ChoiceField(choices=["pos", "phone"], default="pos")
    table = TenantPrimaryKeyRelatedField(queryset=Table.objects.all(), required=False, allow_null=True)
    items = ItemInputSerializer(many=True)
    customer = CustomerInputSerializer(required=False)
    delivery = DeliveryInputSerializer(required=False)
    pickup_time = serializers.DateTimeField(required=False, allow_null=True)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    discount_percent = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=Decimal("0"),
                                                max_value=Decimal("100"), default=Decimal("0"))
    hold = serializers.BooleanField(default=False)
    is_priority = serializers.BooleanField(default=False)

    def validate(self, attrs):
        if attrs["order_type"] == "takeaway" and not (attrs.get("customer") or {}).get("name"):
            raise serializers.ValidationError({"customer": "Customer name is required for takeaway."})
        if attrs["order_type"] == "delivery":
            if not attrs.get("delivery"):
                raise serializers.ValidationError({"delivery": "Delivery address is required."})
            if not (attrs.get("customer") or {}).get("phone"):
                raise serializers.ValidationError({"customer": "Customer phone is required for delivery."})
        return attrs


class ItemsInputSerializer(serializers.Serializer):
    items = ItemInputSerializer(many=True)


class CancelSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=255)


class DiscountSerializer(serializers.Serializer):
    discount_percent = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=Decimal("0"),
                                                max_value=Decimal("100"))


class KitchenAdvanceSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["confirmed", "preparing", "ready", "completed"])
    station = serializers.ChoiceField(choices=["main", "grill", "bar", "dessert"], required=False, allow_null=True)


class CourierAssignSerializer(serializers.Serializer):
    courier = TenantPrimaryKeyRelatedField(queryset=Employee.objects.filter(is_active=True))


class DeliveryStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["picked_up", "delivered", "failed"])
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class CustomerAddressSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomerAddress
        fields = ["id", "label", "address", "entrance", "apartment", "latitude", "longitude"]


class CustomerSerializer(serializers.ModelSerializer):
    addresses = CustomerAddressSerializer(many=True, read_only=True)
    order_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = Customer
        fields = ["id", "name", "phone", "email", "note", "addresses", "order_count", "created_at"]
