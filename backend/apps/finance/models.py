"""Financial domain.

Order      – what was ordered (operations).
Bill       – what is owed; aggregates one or more orders (e.g. a table session).
Payment    – money received against a bill (many per bill: partial / split / mixed methods).
Refund     – money returned against a specific payment.
Invoice    – immutable fiscal document issued for a bill.
CashTransaction – movement of physical cash in a cash account during a shift.
"""
from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from apps.core.models import TenantOwnedModel

MONEY = {"max_digits": 14, "decimal_places": 2}


class PaymentMethod(TenantOwnedModel):
    class Kind(models.TextChoices):
        CASH = "cash"
        CARD = "card"
        TRANSFER = "transfer"
        OTHER = "other"

    code = models.SlugField(max_length=30)
    name = models.CharField(max_length=80)
    name_translations = models.JSONField(default=dict, blank=True)
    kind = models.CharField(max_length=20, choices=Kind.choices)
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        unique_together = [("restaurant", "code")]

    def __str__(self) -> str:
        return self.name


class Bill(TenantOwnedModel):
    class Status(models.TextChoices):
        OPEN = "open"
        PARTIALLY_PAID = "partially_paid"
        PAID = "paid"
        VOID = "void"

    number = models.PositiveIntegerField()
    table_session = models.ForeignKey(
        "tables.TableSession", null=True, blank=True, on_delete=models.PROTECT, related_name="bills"
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN, db_index=True)
    subtotal = models.DecimalField(**MONEY, default=Decimal("0"))
    discount_amount = models.DecimalField(**MONEY, default=Decimal("0"))
    service_charge_amount = models.DecimalField(**MONEY, default=Decimal("0"))
    tax_amount = models.DecimalField(**MONEY, default=Decimal("0"))
    delivery_fee = models.DecimalField(**MONEY, default=Decimal("0"))
    total = models.DecimalField(**MONEY, default=Decimal("0"))
    paid_amount = models.DecimalField(**MONEY, default=Decimal("0"))
    refunded_amount = models.DecimalField(**MONEY, default=Decimal("0"))
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        unique_together = [("restaurant", "number")]
        constraints = [
            models.UniqueConstraint(
                fields=["table_session"],
                condition=Q(table_session__isnull=False) & ~Q(status="void"),
                name="one_live_bill_per_session",
            )
        ]

    @property
    def balance_due(self) -> Decimal:
        return max(self.total - self.paid_amount + self.refunded_amount, Decimal("0"))


class Payment(TenantOwnedModel):
    class Status(models.TextChoices):
        COMPLETED = "completed"
        VOIDED = "voided"

    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="payments")
    method = models.ForeignKey(PaymentMethod, on_delete=models.PROTECT)
    amount = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0.01"))])
    tendered = models.DecimalField(**MONEY, null=True, blank=True)
    change_given = models.DecimalField(**MONEY, default=Decimal("0"))
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.COMPLETED)
    payer_label = models.CharField(max_length=60, blank=True, help_text="e.g. 'Guest 2' for split bills.")
    reference = models.CharField(max_length=120, blank=True)
    idempotency_key = models.CharField(max_length=80)
    shift = models.ForeignKey("CashierShift", null=True, blank=True, on_delete=models.PROTECT, related_name="payments")
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["created_at"]
        unique_together = [("restaurant", "idempotency_key")]

    @property
    def refundable_amount(self) -> Decimal:
        refunded = sum((r.amount for r in self.refunds.all()), Decimal("0"))
        return self.amount - refunded


class PaymentAllocation(models.Model):
    """Optional split-by-items allocation of a payment to specific order items."""

    payment = models.ForeignKey(Payment, on_delete=models.CASCADE, related_name="allocations")
    order_item = models.ForeignKey("orders.OrderItem", on_delete=models.PROTECT, related_name="allocations")
    amount = models.DecimalField(**MONEY)


class Refund(TenantOwnedModel):
    payment = models.ForeignKey(Payment, on_delete=models.PROTECT, related_name="refunds")
    amount = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0.01"))])
    reason = models.CharField(max_length=255)
    shift = models.ForeignKey("CashierShift", null=True, blank=True, on_delete=models.PROTECT)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    idempotency_key = models.CharField(max_length=80)

    class Meta:
        unique_together = [("restaurant", "idempotency_key")]


class Invoice(TenantOwnedModel):
    number = models.CharField(max_length=40)
    bill = models.OneToOneField(Bill, on_delete=models.PROTECT, related_name="invoice")
    customer_name = models.CharField(max_length=160, blank=True)
    customer_tax_id = models.CharField(max_length=40, blank=True)
    issued_at = models.DateTimeField(auto_now_add=True)
    snapshot = models.JSONField(help_text="Immutable copy of lines and totals at issue time.")

    class Meta:
        ordering = ["-issued_at"]
        unique_together = [("restaurant", "number")]


class CashAccount(TenantOwnedModel):
    class Kind(models.TextChoices):
        DRAWER = "drawer"
        SAFE = "safe"
        BANK = "bank"

    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.DRAWER)
    balance = models.DecimalField(**MONEY, default=Decimal("0"))
    is_active = models.BooleanField(default=True)

    def __str__(self) -> str:
        return self.name


class CashierShift(TenantOwnedModel):
    class Status(models.TextChoices):
        OPEN = "open"
        CLOSED = "closed"

    number = models.PositiveIntegerField()
    cash_account = models.ForeignKey(CashAccount, on_delete=models.PROTECT, related_name="shifts")
    terminal = models.CharField(max_length=40, default="POS #1")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    opened_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    opened_at = models.DateTimeField(auto_now_add=True)
    opening_balance = models.DecimalField(**MONEY, validators=[MinValueValidator(0)])
    closed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT,
                                  related_name="+")
    closed_at = models.DateTimeField(null=True, blank=True)
    expected_cash = models.DecimalField(**MONEY, null=True, blank=True)
    actual_cash = models.DecimalField(**MONEY, null=True, blank=True)
    difference = models.DecimalField(**MONEY, null=True, blank=True)
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["-opened_at"]
        unique_together = [("restaurant", "number")]
        constraints = [
            models.UniqueConstraint(fields=["cash_account"], condition=Q(status="open"),
                                    name="one_open_shift_per_cash_account")
        ]


class CashTransaction(TenantOwnedModel):
    class Kind(models.TextChoices):
        OPENING = "opening"
        SALE = "sale"
        REFUND = "refund"
        CASH_IN = "cash_in"
        CASH_OUT = "cash_out"
        CLOSING_ADJUSTMENT = "closing_adjustment"

    cash_account = models.ForeignKey(CashAccount, on_delete=models.PROTECT, related_name="transactions")
    shift = models.ForeignKey(CashierShift, null=True, blank=True, on_delete=models.PROTECT,
                              related_name="transactions")
    kind = models.CharField(max_length=30, choices=Kind.choices)
    amount = models.DecimalField(**MONEY, help_text="Signed: + into the drawer, - out of it.")
    payment = models.ForeignKey(Payment, null=True, blank=True, on_delete=models.PROTECT)
    refund = models.ForeignKey(Refund, null=True, blank=True, on_delete=models.PROTECT)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-created_at"]
