from django.db import transaction
from django.db.models import Count, Prefetch
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.realtime.broadcast import publish, restaurant_group
from apps.core.viewsets import TenantModelViewSet, TenantScopedMixin
from apps.tables.models import TableSession

from . import services
from .filters import OrderFilter
from .models import KITCHEN_STATUSES, Customer, Delivery, Order, OrderItem
from .pricing import ItemInput
from .serializers import (
    CancelSerializer,
    CourierAssignSerializer,
    CustomerSerializer,
    DeliverySerializer,
    DeliveryStatusSerializer,
    DiscountSerializer,
    ItemsInputSerializer,
    KitchenAdvanceSerializer,
    OrderCreateSerializer,
    OrderDetailSerializer,
    OrderListSerializer,
)


def to_items(data) -> list[ItemInput]:
    return [ItemInput(product_id=i["product_id"], quantity=i["quantity"], variant_id=i.get("variant_id"),
                      addon_ids=i.get("addon_ids") or [], note=i.get("note") or "") for i in data]


class OrderViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "orders"
    queryset = Order.objects.select_related("table", "created_by", "bill", "delivery").prefetch_related("items")
    filterset_class = OrderFilter
    search_fields = ["=number", "customer_name", "customer_phone", "table__number"]
    ordering_fields = ["created_at", "number", "total"]
    action_permissions = {
        "create": "pos.create", "add_items": "pos.update", "send": "pos.update", "hold": "pos.update",
        "discount": "pos.update", "edit": "update", "complete": "update", "cancel": "delete",
        "approve": "qr_ordering.update",
    }

    def get_serializer_class(self):
        return OrderDetailSerializer if self.action != "list" else OrderListSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action != "list":
            qs = qs.prefetch_related("status_history__changed_by", "tickets")
        return qs

    def _detail(self, order, code=status.HTTP_200_OK):
        order = self.get_queryset().get(pk=order.pk)
        return Response(OrderDetailSerializer(order, context=self.get_serializer_context()).data, status=code)

    @extend_schema(request=OrderCreateSerializer, responses=OrderDetailSerializer)
    def create(self, request):
        ser = OrderCreateSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        customer = d.get("customer") or {}
        delivery = d.get("delivery")
        order = services.create_order(
            request.restaurant,
            order_type=d["order_type"], source=d["source"], items=to_items(d["items"]), user=request.user,
            employee=request.employee, table=d.get("table"),
            customer=services.CustomerInput(**customer) if customer else None,
            delivery=services.DeliveryInput(**delivery) if delivery else None,
            pickup_time=d.get("pickup_time"), note=d["note"], discount_percent=d["discount_percent"],
            hold=d["hold"], is_priority=d["is_priority"],
            idempotency_key=request.headers.get("Idempotency-Key", "")[:80],
        )
        return self._detail(order, status.HTTP_201_CREATED)

    @extend_schema(request=ItemsInputSerializer, responses=OrderDetailSerializer)
    @action(detail=True, methods=["post"], url_path="add-items")
    def add_items(self, request, pk=None):
        ser = ItemsInputSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = services.add_items(self.get_object(), to_items(ser.validated_data["items"]), user=request.user)
        return self._detail(order)

    @extend_schema(request=ItemsInputSerializer, responses=OrderDetailSerializer)
    @action(detail=True, methods=["put"])
    def edit(self, request, pk=None):
        ser = ItemsInputSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = services.replace_items(self.get_object(), to_items(ser.validated_data["items"]), user=request.user)
        return self._detail(order)

    @action(detail=True, methods=["post"])
    def send(self, request, pk=None):
        return self._detail(services.send_to_kitchen(self.get_object(), user=request.user))

    @action(detail=True, methods=["post"])
    def hold(self, request, pk=None):
        return self._detail(services.hold(self.get_object(), user=request.user))

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        return self._detail(services.approve(self.get_object(), user=request.user))

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        return self._detail(services.complete(self.get_object(), user=request.user))

    @extend_schema(request=DiscountSerializer, responses=OrderDetailSerializer)
    @action(detail=True, methods=["post"])
    def discount(self, request, pk=None):
        ser = DiscountSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return self._detail(services.apply_discount(self.get_object(), ser.validated_data["discount_percent"],
                                                    user=request.user))

    @extend_schema(request=CancelSerializer, responses=OrderDetailSerializer)
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        ser = CancelSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return self._detail(services.cancel(self.get_object(), reason=ser.validated_data["reason"],
                                            user=request.user))


class KitchenBoardView(TenantScopedMixin, APIView):
    module_code = "kitchen"
    action_permissions = {"get": "read", "post": "update"}

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        station = request.query_params.get("station") or None
        qs = (
            Order.objects.filter(restaurant=request.restaurant, status__in=KITCHEN_STATUSES)
            .select_related("table", "waiter__user", "delivery__courier__user")
            .prefetch_related(Prefetch("items", queryset=OrderItem.objects.filter(is_voided=False)), "tickets")
            .order_by("-is_priority", "created_at")
        )
        if station:
            qs = qs.filter(tickets__station=station).distinct()
        cards = []
        for order in qs:
            ticket = next((t for t in order.tickets.all() if t.station == station), None) if station else None
            items = [i for i in order.items.all() if not station or i.station == station]
            cards.append({
                "id": order.id,
                "number": order.number,
                "status": ticket.status if ticket else order.status,
                "order_status": order.status,
                "order_type": order.order_type,
                "source": order.source,
                "is_priority": order.is_priority,
                "table": order.table.number if order.table_id else None,
                "waiter": order.waiter.user.display_name if order.waiter_id else None,
                "customer_name": order.customer_name,
                "pickup_time": order.pickup_time,
                "courier": (order.delivery.courier.user.display_name
                            if hasattr(order, "delivery") and order.delivery.courier_id else None),
                "note": order.note,
                "created_at": order.created_at,
                "accepted_at": order.accepted_at,
                "items": [{"id": i.id, "name": i.product_name, "variant": i.variant_name, "quantity": i.quantity,
                           "note": i.note, "station": i.station, "addons": [a["name"] for a in i.addons]}
                          for i in items],
                "stations": sorted({t.station: t.status for t in order.tickets.all()}.items()),
            })
        return Response({"server_time": timezone.now(), "orders": cards})


class KitchenAdvanceView(TenantScopedMixin, APIView):
    module_code = "kitchen"
    action_permissions = {"post": "update"}

    @extend_schema(responses=OpenApiTypes.OBJECT, request=KitchenAdvanceSerializer)
    def post(self, request, pk: int):
        order = Order.objects.filter(restaurant=request.restaurant, pk=pk).first()
        if order is None:
            raise BusinessRuleError("Order not found.", code="not_found")
        ser = KitchenAdvanceSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = services.advance_kitchen(order, ser.validated_data["status"],
                                         station=ser.validated_data.get("station"), user=request.user)
        return Response({"id": order.id, "status": order.status})


class TableSessionView(TenantScopedMixin, APIView):
    """All orders + live bill of one table session (POS table view)."""

    module_code = "pos"
    action_permissions = {"get": "read"}

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, pk: int):
        from apps.finance.serializers import BillSerializer

        session = TableSession.objects.filter(restaurant=request.restaurant, pk=pk).select_related("table").first()
        if session is None:
            raise BusinessRuleError("Session not found.", code="not_found")
        orders = (Order.objects.filter(table_session=session).select_related("table", "created_by", "bill")
                  .prefetch_related("items", "status_history", "tickets"))
        bill = session.bills.exclude(status="void").first()
        return Response({
            "id": session.id, "status": session.status, "table": {"id": session.table_id,
                                                                  "number": session.table.number},
            "opened_at": session.opened_at, "guests_count": session.guests_count,
            "orders": OrderDetailSerializer(orders, many=True).data,
            "bill": BillSerializer(bill).data if bill else None,
        })


class DeliveryViewSet(TenantScopedMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    module_code = "delivery"
    serializer_class = DeliverySerializer
    queryset = Delivery.objects.select_related("order", "courier__user")
    filterset_fields = {"status": ["exact", "in"], "courier": ["exact"]}
    search_fields = ["address", "order__customer_name", "order__customer_phone", "=order__number"]
    ordering_fields = ["created_at"]
    action_permissions = {"assign": "update", "set_status": "update", "couriers": "pos.read"}

    def get_queryset(self):
        qs = super().get_queryset()
        employee = self.request.employee
        # Delivery staff without broader rights only see their own deliveries.
        from apps.core.access import has_permission

        if not has_permission(employee, "delivery", "create") and not has_permission(employee, "orders", "update"):
            qs = qs.filter(courier=employee)
        return qs

    @extend_schema(responses=OpenApiTypes.OBJECT)
    @action(detail=False, methods=["get"])
    def couriers(self, request):
        """Active employees who can work deliveries (for POS / dispatch pickers)."""
        from apps.accounts.models import Employee
        from apps.core.access import has_permission

        employees = Employee.objects.filter(restaurant=request.restaurant, is_active=True).select_related("user")
        return Response([
            {"id": e.id, "name": e.user.display_name}
            for e in employees
            # Couriers work deliveries but do not manage orders (cashiers, managers, admins do).
            if has_permission(e, "delivery", "update") and not has_permission(e, "orders", "update")
        ])

    def _emit(self, delivery):
        publish(restaurant_group(delivery.restaurant_id), "delivery.updated",
                {"id": delivery.id, "status": delivery.status, "order_id": delivery.order_id})

    @extend_schema(request=CourierAssignSerializer, responses=DeliverySerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def assign(self, request, pk=None):
        delivery = self.get_object()
        ser = CourierAssignSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        if delivery.status in (Delivery.Status.DELIVERED, Delivery.Status.FAILED):
            raise BusinessRuleError("Delivery is closed.", code="delivery_closed")
        delivery.courier = ser.validated_data["courier"]
        delivery.status = Delivery.Status.ASSIGNED
        delivery.assigned_at = timezone.now()
        delivery.save()
        audit.record(restaurant=delivery.restaurant, action="delivery.assign", entity=delivery, request=request,
                     summary=f"#{delivery.order.number} → {delivery.courier}")
        self._emit(delivery)
        return Response(DeliverySerializer(delivery).data)

    @extend_schema(request=DeliveryStatusSerializer, responses=DeliverySerializer)
    @action(detail=True, methods=["post"], url_path="status")
    @transaction.atomic
    def set_status(self, request, pk=None):
        delivery = self.get_object()
        ser = DeliveryStatusSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        new = ser.validated_data["status"]
        allowed = {
            Delivery.Status.ASSIGNED: {"picked_up", "failed"},
            Delivery.Status.PICKED_UP: {"delivered", "failed"},
            Delivery.Status.PENDING: {"failed"},
        }
        if new not in allowed.get(delivery.status, set()):
            raise BusinessRuleError(f"Cannot move delivery from {delivery.status} to {new}.",
                                    code="invalid_transition")
        delivery.status = new
        now = timezone.now()
        if new == "picked_up":
            delivery.picked_up_at = now
        if new == "delivered":
            delivery.delivered_at = now
        delivery.note = ser.validated_data["note"] or delivery.note
        delivery.save()
        if new == "delivered" and delivery.order.status in KITCHEN_STATUSES:
            services.complete(delivery.order, user=request.user)
        audit.record(restaurant=delivery.restaurant, action=f"delivery.{new}", entity=delivery, request=request)
        self._emit(delivery)
        return Response(DeliverySerializer(delivery).data)


class CustomerViewSet(TenantModelViewSet):
    module_code = "orders"
    serializer_class = CustomerSerializer
    queryset = (Customer.objects.prefetch_related("addresses").annotate(order_count=Count("orders"))
                .order_by("-created_at"))
    search_fields = ["name", "phone"]
    ordering_fields = ["name", "created_at"]
