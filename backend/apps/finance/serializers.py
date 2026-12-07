from decimal import Decimal

from rest_framework import serializers

from apps.core.serializers_base import TenantPrimaryKeyRelatedField, TranslationsField

from .models import Bill, CashAccount, CashierShift, CashTransaction, Invoice, Payment, PaymentMethod, Refund


class PaymentMethodSerializer(serializers.ModelSerializer):
    name_translations = TranslationsField(required=False)

    class Meta:
        model = PaymentMethod
        fields = ["id", "code", "name", "name_translations", "kind", "is_active", "sort_order"]


class RefundSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)

    class Meta:
        model = Refund
        fields = ["id", "payment", "amount", "reason", "created_by_name", "created_at"]


class PaymentSerializer(serializers.ModelSerializer):
    method_name = serializers.CharField(source="method.name", read_only=True)
    method_kind = serializers.CharField(source="method.kind", read_only=True)
    received_by_name = serializers.CharField(source="received_by.display_name", default=None, read_only=True)
    bill_number = serializers.IntegerField(source="bill.number", read_only=True)
    refunds = RefundSerializer(many=True, read_only=True)

    class Meta:
        model = Payment
        fields = ["id", "bill", "bill_number", "method", "method_name", "method_kind", "amount", "tendered",
                  "change_given", "status", "payer_label", "reference", "received_by_name", "refunds", "created_at"]


class BillSerializer(serializers.ModelSerializer):
    payments = PaymentSerializer(many=True, read_only=True)
    balance_due = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    table_number = serializers.CharField(source="table_session.table.number", default=None, read_only=True)
    order_numbers = serializers.SerializerMethodField()
    invoice_number = serializers.CharField(source="invoice.number", default=None, read_only=True)

    class Meta:
        model = Bill
        fields = ["id", "number", "status", "table_session", "table_number", "order_numbers", "subtotal",
                  "discount_amount", "service_charge_amount", "tax_amount", "delivery_fee", "total", "paid_amount",
                  "refunded_amount", "balance_due", "payments", "invoice_number", "created_at", "closed_at"]

    def get_order_numbers(self, obj) -> list[int]:
        return [o.number for o in obj.orders.all() if o.status != "cancelled"]


class PayInputSerializer(serializers.Serializer):
    method = TenantPrimaryKeyRelatedField(queryset=PaymentMethod.objects.all())
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    tendered = serializers.DecimalField(max_digits=14, decimal_places=2, required=False, allow_null=True)
    payer_label = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    reference = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    allocations = serializers.ListField(
        child=serializers.ListField(min_length=2, max_length=2), required=False, default=list,
        help_text="[[order_item_id, amount], ...] for split-by-items payments",
    )


class SplitEqualSerializer(serializers.Serializer):
    parts = serializers.IntegerField(min_value=2, max_value=50)


class SplitItemsSerializer(serializers.Serializer):
    groups = serializers.ListField(child=serializers.ListField(child=serializers.IntegerField(), min_length=1),
                                   min_length=1)


class RefundInputSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    reason = serializers.CharField(max_length=255)


class InvoiceInputSerializer(serializers.Serializer):
    customer_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    customer_tax_id = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")


class InvoiceSerializer(serializers.ModelSerializer):
    bill_number = serializers.IntegerField(source="bill.number", read_only=True)

    class Meta:
        model = Invoice
        fields = ["id", "number", "bill", "bill_number", "customer_name", "customer_tax_id", "issued_at", "snapshot"]


class CashAccountSerializer(serializers.ModelSerializer):
    class Meta:
        model = CashAccount
        fields = ["id", "name", "kind", "balance", "is_active", "branch"]
        read_only_fields = ["balance"]


class CashTransactionSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.display_name", default=None, read_only=True)

    class Meta:
        model = CashTransaction
        fields = ["id", "kind", "amount", "note", "payment", "refund", "created_by_name", "created_at"]


class ShiftSerializer(serializers.ModelSerializer):
    opened_by_name = serializers.CharField(source="opened_by.display_name", read_only=True)
    closed_by_name = serializers.CharField(source="closed_by.display_name", default=None, read_only=True)
    cash_account_name = serializers.CharField(source="cash_account.name", read_only=True)

    class Meta:
        model = CashierShift
        fields = ["id", "number", "terminal", "status", "cash_account", "cash_account_name", "opened_by_name",
                  "opened_at", "opening_balance", "closed_by_name", "closed_at", "expected_cash", "actual_cash",
                  "difference", "note"]


class OpenShiftSerializer(serializers.Serializer):
    cash_account = TenantPrimaryKeyRelatedField(queryset=CashAccount.objects.filter(is_active=True))
    opening_balance = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"))
    terminal = serializers.CharField(max_length=40, default="POS #1")


class CloseShiftSerializer(serializers.Serializer):
    actual_cash = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"))
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class CashMovementSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["cash_in", "cash_out"])
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    note = serializers.CharField(max_length=255)
