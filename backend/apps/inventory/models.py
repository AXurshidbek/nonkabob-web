from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models

from apps.core.models import TenantOwnedModel

QTY = {"max_digits": 14, "decimal_places": 3}
MONEY = {"max_digits": 14, "decimal_places": 2}


class Unit(models.TextChoices):
    KG = "kg"
    G = "g"
    L = "l"
    ML = "ml"
    PCS = "pcs"


class Warehouse(TenantOwnedModel):
    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    name = models.CharField(max_length=120)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class Ingredient(TenantOwnedModel):
    name = models.CharField(max_length=120)
    name_translations = models.JSONField(default=dict, blank=True)
    unit = models.CharField(max_length=5, choices=Unit.choices, default=Unit.KG)
    cost_per_unit = models.DecimalField(**MONEY, default=Decimal("0"))
    low_stock_threshold = models.DecimalField(**QTY, default=Decimal("0"))
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        unique_together = [("restaurant", "name")]

    def __str__(self) -> str:
        return self.name


class RecipeItem(models.Model):
    """Ingredient consumed per one unit of a product (optionally of a specific variant)."""

    product = models.ForeignKey("catalog.Product", on_delete=models.CASCADE, related_name="recipe_items")
    variant = models.ForeignKey("catalog.ProductVariant", null=True, blank=True, on_delete=models.CASCADE)
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT, related_name="recipe_items")
    quantity = models.DecimalField(**QTY, validators=[MinValueValidator(Decimal("0.001"))])

    class Meta:
        unique_together = [("product", "variant", "ingredient")]


class Stock(TenantOwnedModel):
    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="stocks")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.CASCADE, related_name="stocks")
    quantity = models.DecimalField(**QTY, default=Decimal("0"))

    class Meta:
        unique_together = [("warehouse", "ingredient")]


class StockMovement(TenantOwnedModel):
    class Kind(models.TextChoices):
        PURCHASE = "purchase"
        CONSUMPTION = "consumption"
        CONSUMPTION_REVERSAL = "consumption_reversal"
        ADJUSTMENT = "adjustment"
        WASTE = "waste"
        TRANSFER_IN = "transfer_in"
        TRANSFER_OUT = "transfer_out"

    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT)
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT, related_name="movements")
    kind = models.CharField(max_length=30, choices=Kind.choices)
    quantity = models.DecimalField(**QTY, help_text="Signed change (+ in, - out).")
    balance_after = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**MONEY, null=True, blank=True)
    order = models.ForeignKey("orders.Order", null=True, blank=True, on_delete=models.SET_NULL)
    purchase = models.ForeignKey("Purchase", null=True, blank=True, on_delete=models.SET_NULL)
    expiry_date = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-created_at", "-id"]


class Supplier(TenantOwnedModel):
    name = models.CharField(max_length=160)
    contact_name = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=255, blank=True)
    tax_id = models.CharField(max_length=40, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class Purchase(TenantOwnedModel):
    class Status(models.TextChoices):
        DRAFT = "draft"
        ORDERED = "ordered"
        RECEIVED = "received"
        CANCELLED = "cancelled"

    number = models.PositiveIntegerField()
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="purchases")
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    expected_at = models.DateField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    total = models.DecimalField(**MONEY, default=Decimal("0"))
    note = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-created_at"]
        unique_together = [("restaurant", "number")]


class PurchaseItem(models.Model):
    purchase = models.ForeignKey(Purchase, on_delete=models.CASCADE, related_name="items")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT)
    quantity = models.DecimalField(**QTY, validators=[MinValueValidator(Decimal("0.001"))])
    unit_cost = models.DecimalField(**MONEY, validators=[MinValueValidator(0)])
    expiry_date = models.DateField(null=True, blank=True)

    @property
    def line_total(self) -> Decimal:
        return (self.quantity * self.unit_cost).quantize(Decimal("0.01"))
