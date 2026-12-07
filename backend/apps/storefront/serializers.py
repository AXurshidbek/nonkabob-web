from rest_framework import serializers

from apps.orders.serializers import CustomerInputSerializer, DeliveryInputSerializer, ItemInputSerializer


class GuestOrderSerializer(serializers.Serializer):
    items = ItemInputSerializer(many=True)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate_items(self, items):
        if not items or len(items) > 50:
            raise serializers.ValidationError("Between 1 and 50 lines per order.")
        return items


class WebsiteOrderSerializer(serializers.Serializer):
    order_type = serializers.ChoiceField(choices=["takeaway", "delivery"])
    items = ItemInputSerializer(many=True)
    customer = CustomerInputSerializer()
    delivery = DeliveryInputSerializer(required=False)
    pickup_time = serializers.DateTimeField(required=False, allow_null=True)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if not attrs["customer"].get("name") or not attrs["customer"].get("phone"):
            raise serializers.ValidationError({"customer": "Name and phone are required."})
        if attrs["order_type"] == "delivery" and not attrs.get("delivery"):
            raise serializers.ValidationError({"delivery": "Address is required for delivery."})
        if attrs.get("delivery"):
            attrs["delivery"]["courier_id"] = None
            attrs["delivery"]["fee"] = None  # always the restaurant's configured fee
        if not attrs["items"] or len(attrs["items"]) > 50:
            raise serializers.ValidationError({"items": "Between 1 and 50 lines per order."})
        return attrs
