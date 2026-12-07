import uuid
from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models

from apps.catalog.models import Station
from apps.core.models import TenantOwnedModel

MONEY = {"max_digits": 14, "decimal_places": 2, "default": Decimal("0")}


class Customer(TenantOwnedModel):
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=40, db_index=True)
    email = models.EmailField(blank=True)
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["name"]
        unique_together = [("restaurant", "phone")]

    def __str__(self) -> str:
        return f"{self.name} ({self.phone})"


class CustomerAddress(models.Model):
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="addresses")
    label = models.CharField(max_length=40, blank=True)
    address = models.CharField(max_length=255)
    entrance = models.CharField(max_length=20, blank=True)
    apartment = models.CharField(max_length=20, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)


class OrderType(models.TextChoices):
    DINE_IN = "dine_in", "Dine-in"
    TAKEAWAY = "takeaway", "Takeaway"
    DELIVERY = "delivery", "Delivery"


class OrderSource(models.TextChoices):
    POS = "pos", "POS"
    QR = "qr", "QR Order"
    WEBSITE = "website", "Website"
    PHONE = "phone", "Phone"


class OrderStatus(models.TextChoices):
    DRAFT = "draft", "Held"
    PENDING_APPROVAL = "pending_approval", "Pending approval"
    NEW = "new", "New"
    CONFIRMED = "confirmed", "Confirmed"
    PREPARING = "preparing", "Preparing"
    READY = "ready", "Ready"
    COMPLETED = "completed", "Completed"
    CANCELLED = "cancelled", "Cancelled"


KITCHEN_STATUSES = (OrderStatus.NEW, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY)
OPEN_STATUSES = (OrderStatus.DRAFT, OrderStatus.PENDING_APPROVAL, *KITCHEN_STATUSES)


class Order(TenantOwnedModel):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    number = models.PositiveIntegerField()
    order_type = models.CharField(max_length=20, choices=OrderType.choices)
    source = models.CharField(max_length=20, choices=OrderSource.choices, default=OrderSource.POS)
    status = models.CharField(max_length=20, choices=OrderStatus.choices, default=OrderStatus.NEW, db_index=True)
    is_priority = models.BooleanField(default=False)

    table = models.ForeignKey("tables.Table", null=True, blank=True, on_delete=models.PROTECT, related_name="orders")
    table_session = models.ForeignKey(
        "tables.TableSession", null=True, blank=True, on_delete=models.PROTECT, related_name="orders"
    )
    session_guest = models.ForeignKey("tables.SessionGuest", null=True, blank=True, on_delete=models.SET_NULL)
    customer = models.ForeignKey(Customer, null=True, blank=True, on_delete=models.SET_NULL, related_name="orders")
    customer_name = models.CharField(max_length=120, blank=True)
    customer_phone = models.CharField(max_length=40, blank=True)
    pickup_time = models.DateTimeField(null=True, blank=True)
    bill = models.ForeignKey("finance.Bill", null=True, blank=True, on_delete=models.SET_NULL, related_name="orders")

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    waiter = models.ForeignKey("accounts.Employee", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    note = models.CharField(max_length=500, blank=True)

    subtotal = models.DecimalField(**MONEY)
    discount_percent = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("0"))
    discount_amount = models.DecimalField(**MONEY)
    service_charge_amount = models.DecimalField(**MONEY)
    tax_amount = models.DecimalField(**MONEY)
    delivery_fee = models.DecimalField(**MONEY)
    total = models.DecimalField(**MONEY)

    idempotency_key = models.CharField(max_length=80, blank=True)
    cancel_reason = models.CharField(max_length=255, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    stock_consumed = models.BooleanField(default=False)
    accepted_at = models.DateTimeField(null=True, blank=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        unique_together = [("restaurant", "number")]
        constraints = [
            models.UniqueConstraint(
                fields=["restaurant", "idempotency_key"],
                condition=~models.Q(idempotency_key=""),
                name="order_idempotency_per_restaurant",
            )
        ]
        indexes = [models.Index(fields=["restaurant", "status", "created_at"])]

    def __str__(self) -> str:
        return f"#{self.number}"


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("catalog.Product", on_delete=models.PROTECT)
    variant = models.ForeignKey("catalog.ProductVariant", null=True, blank=True, on_delete=models.PROTECT)
    product_name = models.CharField(max_length=160)
    variant_name = models.CharField(max_length=80, blank=True)
    unit_price = models.DecimalField(max_digits=14, decimal_places=2, help_text="Base + variant, after discount.")
    addons = models.JSONField(default=list, blank=True, help_text="[{id, name, price}] snapshot")
    addons_total = models.DecimalField(**MONEY)
    quantity = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    line_total = models.DecimalField(**MONEY)
    note = models.CharField(max_length=255, blank=True)
    station = models.CharField(max_length=20, choices=Station.choices, default=Station.MAIN)
    kitchen_ticket = models.ForeignKey(
        "KitchenTicket", null=True, blank=True, on_delete=models.SET_NULL, related_name="items"
    )
    is_voided = models.BooleanField(default=False)

    class Meta:
        ordering = ["id"]


class OrderStatusHistory(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="status_history")
    from_status = models.CharField(max_length=20, blank=True)
    to_status = models.CharField(max_length=20)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    note = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]


class KitchenTicket(TenantOwnedModel):
    """Per-station slice of an order. The order's kitchen status follows its tickets."""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="tickets")
    station = models.CharField(max_length=20, choices=Station.choices)
    status = models.CharField(max_length=20, choices=OrderStatus.choices, default=OrderStatus.NEW)
    started_at = models.DateTimeField(null=True, blank=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    bumped_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]
        unique_together = [("order", "station")]


class Delivery(TenantOwnedModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        ASSIGNED = "assigned"
        PICKED_UP = "picked_up"
        DELIVERED = "delivered"
        FAILED = "failed"

    order = models.OneToOneField(Order, on_delete=models.CASCADE, related_name="delivery")
    customer = models.ForeignKey(Customer, null=True, blank=True, on_delete=models.SET_NULL)
    address = models.CharField(max_length=255)
    address_details = models.CharField(max_length=255, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    fee = models.DecimalField(**MONEY)
    courier = models.ForeignKey("accounts.Employee", null=True, blank=True, on_delete=models.SET_NULL)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    assigned_at = models.DateTimeField(null=True, blank=True)
    picked_up_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name_plural = "deliveries"
