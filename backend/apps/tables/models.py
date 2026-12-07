import hashlib
import secrets

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from apps.core.models import TenantOwnedModel, TimeStampedModel


def generate_qr_token() -> str:
    # 192 bits of randomness, URL-safe. Never derived from database IDs.
    return secrets.token_urlsafe(24)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


class DiningArea(TenantOwnedModel):
    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    name = models.CharField(max_length=100)
    name_translations = models.JSONField(default=dict, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["sort_order", "name"]

    def __str__(self) -> str:
        return self.name


class Table(TenantOwnedModel):
    class Status(models.TextChoices):
        AVAILABLE = "available"
        OCCUPIED = "occupied"
        RESERVED = "reserved"
        CLEANING = "cleaning"

    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    area = models.ForeignKey(DiningArea, on_delete=models.PROTECT, related_name="tables")
    number = models.CharField(max_length=20)
    seats = models.PositiveSmallIntegerField(default=4, validators=[MinValueValidator(1)])
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.AVAILABLE)
    merged_into = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="merged_tables"
    )
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["area__sort_order", "sort_order", "number"]
        unique_together = [("restaurant", "number")]

    def __str__(self) -> str:
        return f"Table {self.number}"


class QRCode(TenantOwnedModel):
    table = models.ForeignKey(Table, on_delete=models.CASCADE, related_name="qr_codes")
    token = models.CharField(max_length=64, unique=True, default=generate_qr_token, editable=False)
    is_active = models.BooleanField(default=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["table"], condition=Q(is_active=True), name="one_active_qr_per_table")
        ]


class TableSession(TenantOwnedModel):
    """A seating of guests at a table. All orders placed meanwhile share one bill."""

    class Status(models.TextChoices):
        OPEN = "open"
        CLOSED = "closed"

    table = models.ForeignKey(Table, on_delete=models.PROTECT, related_name="sessions")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    guests_count = models.PositiveSmallIntegerField(default=0)
    waiter = models.ForeignKey("accounts.Employee", null=True, blank=True, on_delete=models.SET_NULL)
    opened_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True, blank=True)
    last_activity_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-opened_at"]
        constraints = [
            models.UniqueConstraint(fields=["table"], condition=Q(status="open"), name="one_open_session_per_table")
        ]


class SessionGuest(TimeStampedModel):
    """A device that joined a table session via QR. Only a hash of its token is stored."""

    session = models.ForeignKey(TableSession, on_delete=models.CASCADE, related_name="guests")
    token_hash = models.CharField(max_length=64, unique=True)
    label = models.CharField(max_length=40, blank=True)


class Reservation(TenantOwnedModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        CONFIRMED = "confirmed"
        SEATED = "seated"
        CANCELLED = "cancelled"
        NO_SHOW = "no_show"

    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    table = models.ForeignKey(Table, null=True, blank=True, on_delete=models.SET_NULL, related_name="reservations")
    customer_name = models.CharField(max_length=120)
    customer_phone = models.CharField(max_length=40)
    party_size = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    reserved_for = models.DateTimeField(db_index=True)
    duration_minutes = models.PositiveIntegerField(default=90)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["reserved_for"]
