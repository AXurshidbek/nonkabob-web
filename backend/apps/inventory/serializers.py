from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from rest_framework import serializers

from apps.catalog.models import Product, ProductVariant
from apps.core.serializers_base import TenantPrimaryKeyRelatedField, TranslationsField

from .models import Ingredient, Purchase, PurchaseItem, RecipeItem, Stock, StockMovement, Supplier, Warehouse


class WarehouseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Warehouse
        fields = ["id", "name", "branch", "is_active"]


class IngredientSerializer(serializers.ModelSerializer):
    name_translations = TranslationsField(required=False)
    on_hand = serializers.SerializerMethodField()
    is_low = serializers.SerializerMethodField()

    class Meta:
        model = Ingredient
        fields = ["id", "name", "name_translations", "unit", "cost_per_unit", "low_stock_threshold", "is_active",
                  "on_hand", "is_low"]

    def get_on_hand(self, obj) -> str:
        value = getattr(obj, "on_hand_total", None)
        if value is None:
            value = obj.stocks.aggregate(s=Sum("quantity"))["s"]
        return str(value or Decimal("0"))

    def get_is_low(self, obj) -> bool:
        return bool(obj.low_stock_threshold) and Decimal(self.get_on_hand(obj)) <= obj.low_stock_threshold


class StockSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    low_stock_threshold = serializers.DecimalField(source="ingredient.low_stock_threshold", max_digits=14,
                                                   decimal_places=3, read_only=True)

    class Meta:
        model = Stock
        fields = ["id", "warehouse", "warehouse_name", "ingredient", "ingredient_name", "unit", "quantity",
                  "low_stock_threshold", "updated_at"]


class MovementSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)
    order_number = serializers.IntegerField(source="order.number", default=None, read_only=True)

    class Meta:
        model = StockMovement
        fields = ["id", "warehouse", "warehouse_name", "ingredient", "ingredient_name", "unit", "kind", "quantity",
                  "balance_after", "unit_cost", "order", "order_number", "purchase", "expiry_date", "note",
                  "created_by_name", "created_at"]


class AdjustSerializer(serializers.Serializer):
    warehouse = TenantPrimaryKeyRelatedField(queryset=Warehouse.objects.all())
    ingredient = TenantPrimaryKeyRelatedField(queryset=Ingredient.objects.all())
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3)
    kind = serializers.ChoiceField(choices=["adjustment", "waste"])
    note = serializers.CharField(max_length=255)


class TransferSerializer(serializers.Serializer):
    source = TenantPrimaryKeyRelatedField(queryset=Warehouse.objects.all())
    target = TenantPrimaryKeyRelatedField(queryset=Warehouse.objects.all())
    ingredient = TenantPrimaryKeyRelatedField(queryset=Ingredient.objects.all())
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class RecipeLineSerializer(serializers.Serializer):
    ingredient = TenantPrimaryKeyRelatedField(queryset=Ingredient.objects.all())
    variant = serializers.PrimaryKeyRelatedField(queryset=ProductVariant.objects.all(), allow_null=True,
                                                 required=False)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))


class RecipeSerializer(serializers.Serializer):
    product = TenantPrimaryKeyRelatedField(queryset=Product.objects.all())
    lines = RecipeLineSerializer(many=True)

    def validate(self, attrs):
        for line in attrs["lines"]:
            variant = line.get("variant")
            if variant and variant.product_id != attrs["product"].id:
                raise serializers.ValidationError("Variant does not belong to this product.")
        return attrs


class RecipeItemReadSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)
    variant_name = serializers.CharField(source="variant.name", default=None, read_only=True)

    class Meta:
        model = RecipeItem
        fields = ["id", "product", "variant", "variant_name", "ingredient", "ingredient_name", "unit", "quantity"]


class SupplierSerializer(serializers.ModelSerializer):
    class Meta:
        model = Supplier
        fields = ["id", "name", "contact_name", "phone", "email", "address", "tax_id", "is_active"]


class PurchaseItemSerializer(serializers.ModelSerializer):
    ingredient = TenantPrimaryKeyRelatedField(queryset=Ingredient.objects.all())
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)
    line_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)

    class Meta:
        model = PurchaseItem
        fields = ["id", "ingredient", "ingredient_name", "unit", "quantity", "unit_cost", "expiry_date", "line_total"]


class PurchaseSerializer(serializers.ModelSerializer):
    supplier = TenantPrimaryKeyRelatedField(queryset=Supplier.objects.all())
    warehouse = TenantPrimaryKeyRelatedField(queryset=Warehouse.objects.all())
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    items = PurchaseItemSerializer(many=True)

    class Meta:
        model = Purchase
        fields = ["id", "number", "supplier", "supplier_name", "warehouse", "warehouse_name", "status",
                  "expected_at", "received_at", "total", "note", "items", "created_at"]
        read_only_fields = ["number", "status", "received_at", "total"]

    def validate_items(self, items):
        if not items:
            raise serializers.ValidationError("Add at least one item.")
        return items

    def _write_items(self, purchase, items):
        purchase.items.all().delete()
        PurchaseItem.objects.bulk_create([PurchaseItem(purchase=purchase, **i) for i in items])
        purchase.total = sum((i["quantity"] * i["unit_cost"] for i in items), Decimal("0")).quantize(Decimal("0.01"))
        purchase.save(update_fields=["total"])

    @transaction.atomic
    def create(self, validated_data):
        from .services import next_purchase_number

        items = validated_data.pop("items")
        validated_data["number"] = next_purchase_number(validated_data["restaurant"])
        validated_data["created_by"] = self.context["request"].user
        purchase = super().create(validated_data)
        self._write_items(purchase, items)
        return purchase

    @transaction.atomic
    def update(self, instance, validated_data):
        if instance.status not in (Purchase.Status.DRAFT, Purchase.Status.ORDERED):
            raise serializers.ValidationError("Only draft or ordered purchases can be edited.")
        items = validated_data.pop("items", None)
        purchase = super().update(instance, validated_data)
        if items is not None:
            self._write_items(purchase, items)
        return purchase
