from decimal import Decimal

from django.db.models import Prefetch
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.exceptions import BusinessRuleError
from apps.core.i18n import request_language
from apps.core.viewsets import TenantModelViewSet, TenantScopedMixin
from apps.orders.models import Order

from . import services
from .models import Bill, CashAccount, CashierShift, Invoice, Payment, PaymentMethod
from .printing import build_receipt, get_adapter
from .serializers import (
    BillSerializer,
    CashAccountSerializer,
    CashMovementSerializer,
    CashTransactionSerializer,
    CloseShiftSerializer,
    InvoiceInputSerializer,
    InvoiceSerializer,
    OpenShiftSerializer,
    PayInputSerializer,
    PaymentMethodSerializer,
    PaymentSerializer,
    RefundInputSerializer,
    RefundSerializer,
    ShiftSerializer,
    SplitEqualSerializer,
    SplitItemsSerializer,
)


def _idempotency_key(request) -> str:
    key = request.headers.get("Idempotency-Key", "").strip()
    if not key or len(key) > 80:
        raise BusinessRuleError("An Idempotency-Key header (≤ 80 chars) is required.",
                                code="idempotency_key_required")
    return key


class PaymentMethodViewSet(TenantModelViewSet):
    module_code = "settings"
    serializer_class = PaymentMethodSerializer
    queryset = PaymentMethod.objects.all()
    pagination_class = None
    action_permissions = {"list": "*", "retrieve": "*", "create": "update", "destroy": "update"}

    def perform_destroy(self, instance):
        if instance.payment_set.exists():
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return
        super().perform_destroy(instance)


class BillViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "finance"
    serializer_class = BillSerializer
    queryset = Bill.objects.select_related("table_session__table", "invoice").prefetch_related(
        Prefetch("payments", queryset=Payment.objects.select_related("method", "received_by")
                 .prefetch_related("refunds")),
        Prefetch("orders", queryset=Order.objects.only("id", "number", "status", "bill_id")),
    )
    filterset_fields = {"status": ["exact", "in"], "created_at": ["date", "date__gte", "date__lte"]}
    search_fields = ["=number"]
    ordering_fields = ["created_at", "total"]
    action_permissions = {"pay": "create", "split_equal": "read", "split_items": "read", "invoice": "create",
                          "receipt": "read", "print": "read", "items": "read"}

    def _detail(self, bill, code=status.HTTP_200_OK):
        return Response(BillSerializer(self.get_queryset().get(pk=bill.pk)).data, status=code)

    @extend_schema(request=PayInputSerializer, responses=BillSerializer)
    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        bill = self.get_object()
        ser = PayInputSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        try:
            allocations = [(int(i), Decimal(str(a))) for i, a in d["allocations"]]
        except (TypeError, ValueError, ArithmeticError) as exc:
            raise BusinessRuleError("Invalid allocations.", code="invalid_allocation") from exc
        services.record_payment(bill, method=d["method"], amount=d["amount"], tendered=d.get("tendered"),
                                payer_label=d["payer_label"], reference=d["reference"], allocations=allocations,
                                idempotency_key=_idempotency_key(request), user=request.user)
        return self._detail(bill, status.HTTP_201_CREATED)

    @extend_schema(request=SplitEqualSerializer)
    @action(detail=True, methods=["post"], url_path="split-equal")
    def split_equal(self, request, pk=None):
        ser = SplitEqualSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return Response({"shares": [str(s) for s in services.split_equal(self.get_object(),
                                                                          ser.validated_data["parts"])]})

    @extend_schema(request=SplitItemsSerializer)
    @action(detail=True, methods=["post"], url_path="split-items")
    def split_items(self, request, pk=None):
        ser = SplitItemsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return Response({"groups": services.split_by_items(self.get_object(), ser.validated_data["groups"])})

    @extend_schema(request=InvoiceInputSerializer, responses=InvoiceSerializer)
    @action(detail=True, methods=["post"])
    def invoice(self, request, pk=None):
        ser = InvoiceInputSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.issue_invoice(self.get_object(), user=request.user, **ser.validated_data)
        return Response(InvoiceSerializer(inv).data, status=status.HTTP_201_CREATED)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    @action(detail=True, methods=["get"])
    def items(self, request, pk=None):
        """Billable order lines (for split-by-items)."""
        from apps.orders.models import OrderItem

        rows = (OrderItem.objects.filter(order__bill=self.get_object(), is_voided=False)
                .exclude(order__status__in=("cancelled", "draft")).select_related("order").order_by("id"))
        return Response([{"id": i.id, "order_number": i.order.number, "product_name": i.product_name,
                          "variant_name": i.variant_name, "quantity": i.quantity, "line_total": str(i.line_total)}
                         for i in rows])

    @extend_schema(responses=OpenApiTypes.OBJECT)
    @action(detail=True, methods=["get"])
    def receipt(self, request, pk=None):
        return Response(build_receipt(self.get_object(), request_language(request)))

    @action(detail=True, methods=["post"])
    def print(self, request, pk=None):
        bill = self.get_object()
        receipt = build_receipt(bill, request_language(request))
        get_adapter(request.restaurant).print_receipt(receipt)
        return Response({"queued": False, "mode": "browser", "receipt": receipt})


class PaymentViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "finance"
    serializer_class = PaymentSerializer
    queryset = Payment.objects.select_related("method", "received_by", "bill").prefetch_related("refunds")
    filterset_fields = {"method": ["exact"], "status": ["exact"], "shift": ["exact"],
                        "created_at": ["date", "date__gte", "date__lte"]}
    ordering_fields = ["created_at", "amount"]
    action_permissions = {"refund": "delete"}

    @extend_schema(request=RefundInputSerializer, responses=RefundSerializer)
    @action(detail=True, methods=["post"])
    def refund(self, request, pk=None):
        ser = RefundInputSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        refund = services.refund_payment(self.get_object(), amount=ser.validated_data["amount"],
                                         reason=ser.validated_data["reason"],
                                         idempotency_key=_idempotency_key(request), user=request.user)
        return Response(RefundSerializer(refund).data, status=status.HTTP_201_CREATED)


class InvoiceViewSet(TenantScopedMixin, viewsets.ReadOnlyModelViewSet):
    module_code = "finance"
    serializer_class = InvoiceSerializer
    queryset = Invoice.objects.select_related("bill")
    search_fields = ["number", "customer_name"]
    filterset_fields = {"issued_at": ["date", "date__gte", "date__lte"]}


class CashAccountViewSet(TenantModelViewSet):
    module_code = "finance"
    serializer_class = CashAccountSerializer
    queryset = CashAccount.objects.all()
    pagination_class = None
    action_permissions = {"list": "pos.read"}


class ShiftViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "pos"
    serializer_class = ShiftSerializer
    queryset = CashierShift.objects.select_related("cash_account", "opened_by", "closed_by")
    filterset_fields = ["status", "cash_account"]
    action_permissions = {"current": "read", "open": "create", "close": "update", "cash": "update",
                          "summary": "read", "transactions": "read"}

    @action(detail=False, methods=["get"])
    def current(self, request):
        shift = services.current_shift(request.restaurant, request.user)
        if shift is None:
            return Response(None)
        return Response({**ShiftSerializer(shift).data, "summary": services.shift_summary(shift)})

    @extend_schema(request=OpenShiftSerializer, responses=ShiftSerializer)
    @action(detail=False, methods=["post"])
    def open(self, request):
        ser = OpenShiftSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        shift = services.open_shift(request.restaurant, user=request.user, **ser.validated_data)
        return Response(ShiftSerializer(shift).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=CloseShiftSerializer, responses=ShiftSerializer)
    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        ser = CloseShiftSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        shift = services.close_shift(self.get_object(), user=request.user, **ser.validated_data)
        return Response({**ShiftSerializer(shift).data, "summary": services.shift_summary(shift)})

    @extend_schema(request=CashMovementSerializer, responses=CashTransactionSerializer)
    @action(detail=True, methods=["post"])
    def cash(self, request, pk=None):
        ser = CashMovementSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        tx = services.cash_movement(self.get_object(), user=request.user, **ser.validated_data)
        return Response(CashTransactionSerializer(tx).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"])
    def summary(self, request, pk=None):
        shift = self.get_object()
        return Response({**ShiftSerializer(shift).data, "summary": services.shift_summary(shift)})

    @action(detail=True, methods=["get"])
    def transactions(self, request, pk=None):
        return Response(CashTransactionSerializer(self.get_object().transactions.select_related("created_by"),
                                                  many=True).data)
