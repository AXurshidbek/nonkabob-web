from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from apps.core.models import TenantOwnedModel


class Station(models.TextChoices):
    MAIN = "main", "Main Kitchen"
    GRILL = "grill", "Grill"
    BAR = "bar", "Bar"
    DESSERT = "dessert", "Dessert"


class Category(TenantOwnedModel):
    name = models.CharField(max_length=120, help_text="Default-language name.")
    icon = models.CharField(max_length=40, blank=True)
    image = models.ImageField(upload_to="catalog/categories/", blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    default_station = models.CharField(max_length=20, choices=Station.choices, default=Station.MAIN)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name_plural = "categories"

    def __str__(self) -> str:
        return self.name


class CategoryTranslation(models.Model):
    category = models.ForeignKey(Category, on_delete=models.CASCADE, related_name="translations")
    language = models.CharField(max_length=5)
    name = models.CharField(max_length=120)

    class Meta:
        unique_together = [("category", "language")]


class Product(TenantOwnedModel):
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="products")
    name = models.CharField(max_length=160, help_text="Default-language name.")
    description = models.TextField(blank=True)
    sku = models.CharField(max_length=40, blank=True)
    shortcut_code = models.CharField(max_length=10, blank=True, help_text="POS quick-entry code.")
    price = models.DecimalField(max_digits=12, decimal_places=2, validators=[MinValueValidator(0)])
    discount_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("0"),
        validators=[MinValueValidator(0), MaxValueValidator(100)],
    )
    image = models.ImageField(upload_to="catalog/products/", blank=True)
    station = models.CharField(max_length=20, choices=Station.choices, default=Station.MAIN)
    prep_minutes = models.PositiveIntegerField(default=10)
    is_available = models.BooleanField(default=True, help_text="Temporarily sold out when false.")
    is_active = models.BooleanField(default=True, help_text="Hidden everywhere when false.")
    is_featured = models.BooleanField(default=False)
    show_on_website = models.BooleanField(default=True)
    show_on_qr = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    addons = models.ManyToManyField("Addon", blank=True, related_name="products")

    class Meta:
        ordering = ["sort_order", "name"]
        indexes = [models.Index(fields=["restaurant", "category", "is_active"])]

    def __str__(self) -> str:
        return self.name

    @property
    def effective_price(self) -> Decimal:
        if self.discount_percent:
            return (self.price * (Decimal("100") - self.discount_percent) / Decimal("100")).quantize(
                Decimal("0.01")
            )
        return self.price


class ProductTranslation(models.Model):
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="translations")
    language = models.CharField(max_length=5)
    name = models.CharField(max_length=160)
    description = models.TextField(blank=True)

    class Meta:
        unique_together = [("product", "language")]


class ProductVariant(models.Model):
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="variants")
    name = models.CharField(max_length=80)
    name_translations = models.JSONField(default=dict, blank=True)
    price_delta = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0"))
    is_default = models.BooleanField(default=False)
    is_available = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]

    def __str__(self) -> str:
        return f"{self.product.name} / {self.name}"


class Addon(TenantOwnedModel):
    name = models.CharField(max_length=80)
    name_translations = models.JSONField(default=dict, blank=True)
    price = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0"),
                                validators=[MinValueValidator(0)])
    is_available = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name
