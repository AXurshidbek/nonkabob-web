import uuid
from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class TenantQuerySet(models.QuerySet):
    def for_restaurant(self, restaurant):
        return self.filter(restaurant=restaurant)


class TenantOwnedModel(TimeStampedModel):
    """Base for every record that belongs to exactly one restaurant (tenant scope)."""

    restaurant = models.ForeignKey("core.Restaurant", on_delete=models.CASCADE, related_name="+")

    objects = TenantQuerySet.as_manager()

    class Meta:
        abstract = True


# ---------------------------------------------------------------------------
# SaaS level
# ---------------------------------------------------------------------------
class Plan(TimeStampedModel):
    code = models.SlugField(unique=True)
    name = models.CharField(max_length=100)
    monthly_price = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0"))
    currency = models.CharField(max_length=3, default="UZS")
    module_codes = models.JSONField(default=list, help_text="Modules included in this plan.")
    max_branches = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)

    def __str__(self) -> str:
        return self.name


class Tenant(TimeStampedModel):
    """A customer account of the SaaS (a company). Owns one or more restaurants."""

    name = models.CharField(max_length=200)
    slug = models.SlugField(unique=True)
    is_active = models.BooleanField(default=True)

    def __str__(self) -> str:
        return self.name


class Subscription(TimeStampedModel):
    class Status(models.TextChoices):
        TRIAL = "trial"
        ACTIVE = "active"
        PAST_DUE = "past_due"
        CANCELLED = "cancelled"

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="subscriptions")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.TRIAL)
    current_period_start = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True)


class Restaurant(TimeStampedModel):
    """The tenant isolation boundary: all operational data is scoped to a restaurant."""

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name="restaurants")
    name = models.CharField(max_length=200)
    slug = models.SlugField(unique=True)
    legal_name = models.CharField(max_length=200, blank=True)
    tagline = models.JSONField(default=dict, blank=True, help_text="{lang: text}")
    about = models.JSONField(default=dict, blank=True, help_text="{lang: text}")
    delivery_info = models.JSONField(default=dict, blank=True, help_text="{lang: text}")
    logo = models.ImageField(upload_to="branding/", blank=True)
    cover_image = models.ImageField(upload_to="branding/", blank=True)
    primary_color = models.CharField(max_length=7, default="#0B3B3C")
    accent_color = models.CharField(max_length=7, default="#B53A12")
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=255, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    social_links = models.JSONField(default=dict, blank=True, help_text="{network: url}")
    working_hours = models.JSONField(
        default=list, blank=True, help_text="[{day: 0-6, open: 'HH:MM', close: 'HH:MM', closed: bool}]"
    )
    is_active = models.BooleanField(default=True)

    def __str__(self) -> str:
        return self.name


class Branch(TenantOwnedModel):
    name = models.CharField(max_length=200)
    code = models.SlugField(max_length=50)
    address = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    is_main = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("restaurant", "code")]
        ordering = ["-is_main", "name"]

    def __str__(self) -> str:
        return self.name


class Domain(TimeStampedModel):
    """Trusted host → restaurant mapping for the public website."""

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="domains")
    host = models.CharField(max_length=253, unique=True)
    is_primary = models.BooleanField(default=False)
    is_verified = models.BooleanField(default=False)


class Module(models.Model):
    code = models.SlugField(primary_key=True, max_length=40)
    name = models.CharField(max_length=100)
    is_core = models.BooleanField(default=False)
    actions = models.JSONField(default=list)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order"]

    def __str__(self) -> str:
        return self.code


class RestaurantModule(TimeStampedModel):
    """Whether a module is available for a restaurant. Disabling never deletes data."""

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="modules")
    module = models.ForeignKey(Module, on_delete=models.CASCADE)
    is_enabled = models.BooleanField(default=True)

    class Meta:
        unique_together = [("restaurant", "module")]


class RestaurantSettings(TimeStampedModel):
    class RoundingMode(models.TextChoices):
        NONE = "none"
        NEAREST_100 = "nearest_100"
        NEAREST_1000 = "nearest_1000"

    restaurant = models.OneToOneField(Restaurant, on_delete=models.CASCADE, related_name="settings")
    currency = models.CharField(max_length=3, default="UZS")
    currency_decimals = models.PositiveSmallIntegerField(default=0, validators=[MaxValueValidator(3)])
    default_language = models.CharField(max_length=5, default="uz")
    enabled_languages = models.JSONField(default=list)
    tax_rate = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("0"),
        validators=[MinValueValidator(0), MaxValueValidator(100)],
    )
    tax_inclusive = models.BooleanField(default=True, help_text="Menu prices already include tax.")
    service_charge_rate = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("10"),
        validators=[MinValueValidator(0), MaxValueValidator(100)],
    )
    service_charge_dine_in_only = models.BooleanField(default=True)
    default_delivery_fee = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0"))
    rounding_mode = models.CharField(max_length=20, choices=RoundingMode.choices, default=RoundingMode.NONE)
    qr_auto_accept = models.BooleanField(default=False, help_text="Accept QR orders without staff approval.")
    qr_ordering_enabled = models.BooleanField(default=True)
    website_ordering_enabled = models.BooleanField(default=True)
    allow_negative_stock = models.BooleanField(default=False)
    order_number_prefix = models.CharField(max_length=10, default="ORD-")
    receipt_footer = models.JSONField(default=dict, blank=True)
    notification_settings = models.JSONField(default=dict, blank=True)
    printer_settings = models.JSONField(
        default=dict, blank=True,
        help_text="Printer routing config. Physical printing goes through a print adapter.",
    )
    default_warehouse = models.ForeignKey(
        "inventory.Warehouse", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )


class OrderNumberSequence(models.Model):
    """Per-restaurant monotonically increasing counter, incremented under row lock."""

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE)
    scope = models.CharField(max_length=20)
    last_value = models.PositiveBigIntegerField(default=0)

    class Meta:
        unique_together = [("restaurant", "scope")]


class AuditLog(models.Model):
    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="+")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=60, db_index=True)
    entity_type = models.CharField(max_length=60)
    entity_id = models.CharField(max_length=64, blank=True)
    summary = models.CharField(max_length=255, blank=True)
    changes = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["restaurant", "entity_type", "entity_id"])]


class Notification(TenantOwnedModel):
    class Level(models.TextChoices):
        INFO = "info"
        WARNING = "warning"
        CRITICAL = "critical"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE)
    module = models.CharField(max_length=40, blank=True)
    kind = models.CharField(max_length=60)
    level = models.CharField(max_length=10, choices=Level.choices, default=Level.INFO)
    title = models.CharField(max_length=200)
    body = models.TextField(blank=True)
    data = models.JSONField(default=dict, blank=True)
    dedupe_key = models.CharField(max_length=120, blank=True, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class File(TenantOwnedModel):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    file = models.FileField(upload_to="uploads/%Y/%m/")
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=100)
    size = models.PositiveIntegerField()
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)


class GalleryImage(TenantOwnedModel):
    image = models.ImageField(upload_to="gallery/")
    caption = models.JSONField(default=dict, blank=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]
