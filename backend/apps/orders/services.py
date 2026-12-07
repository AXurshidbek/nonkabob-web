"""Order lifecycle. All mutating functions run in a DB transaction."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.realtime.broadcast import publish, restaurant_group, session_group
from apps.core.sequences import next_number

from .models import (
    KITCHEN_STATUSES,
    Customer,
    Delivery,
    KitchenTicket,
    Order,
    OrderItem,
    OrderSource,
    OrderStatus,
    OrderStatusHistory,
    OrderType,
)
from .pricing import ItemInput, PricedLine, compute_totals, price_items

KITCHEN_FLOW = [OrderStatus.NEW, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY,
                OrderStatus.COMPLETED]
RANK = {s: i for i, s in enumerate(KITCHEN_FLOW)}
EDITABLE_STATUSES = (OrderStatus.DRAFT, OrderStatus.PENDING_APPROVAL, OrderStatus.NEW)


@dataclass
class CustomerInput:
    name: str = ""
    phone: str = ""


@dataclass
class DeliveryInput:
    address: str
    address_details: str = ""
    fee: Decimal | None = None
    courier_id: int | None = None
    latitude: Decimal | None = None
    longitude: Decimal | None = None


def _event_payload(order: Order) -> dict:
    return {
        "id": order.id,
        "number": order.number,
        "status": order.status,
        "order_type": order.order_type,
        "source": order.source,
        "table_session_id": order.table_session_id,
        "table": order.table.number if order.table_id else None,
    }


def emit(order: Order, event: str) -> None:
    payload = _event_payload(order)
    publish(restaurant_group(order.restaurant_id), event, payload)
    if order.table_session_id:
        publish(session_group(order.table_session_id), event, payload)


def _log_status(order: Order, from_status: str, to_status: str, user=None, note: str = "") -> None:
    OrderStatusHistory.objects.create(order=order, from_status=from_status, to_status=to_status,
                                      changed_by=user, note=note[:255])


def _create_items(order: Order, lines: list[PricedLine]) -> list[OrderItem]:
    return OrderItem.objects.bulk_create([
        OrderItem(
            order=order,
            product=line.product,
            variant=line.variant,
            product_name=line.product.name,
            variant_name=line.variant.name if line.variant else "",
            unit_price=line.unit_price,
            addons=line.addon_snapshot,
            addons_total=line.addons_total,
            quantity=line.quantity,
            line_total=line.line_total,
            note=line.note,
            station=line.product.station,
        )
        for line in lines
    ])


def _sync_tickets(order: Order) -> None:
    """Ensures every non-voided item sits on a kitchen ticket for its station."""
    if order.status not in KITCHEN_STATUSES:
        return
    items = list(order.items.filter(is_voided=False))
    stations = {i.station for i in items}
    tickets = {t.station: t for t in order.tickets.all()}
    for station in stations:
        ticket = tickets.get(station)
        if ticket is None:
            ticket = KitchenTicket.objects.create(restaurant=order.restaurant, order=order, station=station,
                                                  status=OrderStatus.NEW)
            tickets[station] = ticket
        elif any(i.kitchen_ticket_id is None for i in items if i.station == station) and \
                RANK.get(ticket.status, 0) > RANK[OrderStatus.PREPARING]:
            # New items arrived for a station that already finished: reopen it.
            ticket.status = OrderStatus.CONFIRMED
            ticket.ready_at = None
            ticket.save(update_fields=["status", "ready_at", "updated_at"])
    for item in items:
        if item.kitchen_ticket_id is None:
            item.kitchen_ticket = tickets[item.station]
            item.save(update_fields=["kitchen_ticket"])


def recalculate(order: Order) -> Order:
    settings = order.restaurant.settings
    subtotal = sum((i.line_total for i in order.items.filter(is_voided=False)), Decimal("0"))
    totals = compute_totals(subtotal=subtotal, discount_percent=order.discount_percent,
                            order_type=order.order_type, delivery_fee=order.delivery_fee, settings=settings)
    order.subtotal = totals.subtotal
    order.discount_amount = totals.discount_amount
    order.service_charge_amount = totals.service_charge_amount
    order.tax_amount = totals.tax_amount
    order.total = totals.total
    order.save(update_fields=["subtotal", "discount_amount", "service_charge_amount", "tax_amount", "total",
                              "updated_at"])
    if order.bill_id:
        from apps.finance.services import recalculate_bill

        recalculate_bill(order.bill)
    return order


def _attach_bill(order: Order) -> None:
    if order.status in (OrderStatus.DRAFT, OrderStatus.CANCELLED) or order.bill_id:
        return
    from apps.finance.services import bill_for_order

    order.bill = bill_for_order(order)
    order.save(update_fields=["bill", "updated_at"])


@transaction.atomic
def create_order(
    restaurant,
    *,
    order_type: str,
    items: list[ItemInput],
    source: str = OrderSource.POS,
    user=None,
    employee=None,
    table=None,
    table_session=None,
    session_guest=None,
    customer: CustomerInput | None = None,
    delivery: DeliveryInput | None = None,
    pickup_time=None,
    note: str = "",
    discount_percent: Decimal = Decimal("0"),
    hold: bool = False,
    is_priority: bool = False,
    idempotency_key: str = "",
) -> Order:
    if idempotency_key:
        existing = Order.objects.filter(restaurant=restaurant, idempotency_key=idempotency_key).first()
        if existing:
            return existing

    if order_type not in OrderType.values:
        raise BusinessRuleError("Unknown order type.", code="invalid_order_type")
    if not (Decimal("0") <= discount_percent <= Decimal("100")):
        raise BusinessRuleError("Discount must be between 0 and 100%.", code="invalid_discount")

    settings = restaurant.settings
    lines = price_items(restaurant, items, channel=source)

    if order_type == OrderType.DINE_IN:
        if table is None:
            raise BusinessRuleError("Dine-in orders require a table.", code="table_required")
        if table.restaurant_id != restaurant.id:
            raise BusinessRuleError("Table not found.", code="table_not_found")
        if table_session is None:
            from apps.tables.services import open_session

            table_session = open_session(table, waiter=employee)
    elif order_type == OrderType.DELIVERY and delivery is None:
        raise BusinessRuleError("Delivery orders require an address.", code="address_required")

    if hold:
        status = OrderStatus.DRAFT
    elif source == OrderSource.QR and not settings.qr_auto_accept:
        status = OrderStatus.PENDING_APPROVAL
    elif source == OrderSource.WEBSITE:
        # Anonymous online orders are confirmed by staff before reaching the kitchen.
        status = OrderStatus.PENDING_APPROVAL
    else:
        status = OrderStatus.NEW

    customer_obj = None
    if customer and customer.phone:
        customer_obj, _ = Customer.objects.get_or_create(
            restaurant=restaurant, phone=customer.phone.strip(),
            defaults={"name": customer.name.strip() or customer.phone},
        )

    delivery_fee = Decimal("0")
    if order_type == OrderType.DELIVERY:
        delivery_fee = delivery.fee if delivery.fee is not None else settings.default_delivery_fee

    order = Order(
        restaurant=restaurant,
        branch=employee.branch if employee else None,
        number=next_number(restaurant, "order"),
        order_type=order_type,
        source=source,
        status=status,
        is_priority=is_priority,
        table=table,
        table_session=table_session,
        session_guest=session_guest,
        customer=customer_obj,
        customer_name=(customer.name if customer else "")[:120],
        customer_phone=(customer.phone if customer else "")[:40],
        pickup_time=pickup_time,
        created_by=user,
        waiter=employee if order_type == OrderType.DINE_IN else None,
        note=note[:500],
        discount_percent=discount_percent,
        delivery_fee=delivery_fee,
        idempotency_key=idempotency_key,
    )
    try:
        with transaction.atomic():
            order.save()
    except IntegrityError:
        if idempotency_key:
            return Order.objects.get(restaurant=restaurant, idempotency_key=idempotency_key)
        raise

    _create_items(order, lines)
    _log_status(order, "", status, user)

    if order_type == OrderType.DELIVERY:
        courier = None
        if delivery.courier_id:
            from apps.accounts.models import Employee

            courier = Employee.objects.filter(restaurant=restaurant, id=delivery.courier_id, is_active=True).first()
            if courier is None:
                raise BusinessRuleError("Courier not found.", code="courier_not_found")
        Delivery.objects.create(
            restaurant=restaurant, order=order, customer=customer_obj, address=delivery.address[:255],
            address_details=delivery.address_details[:255], latitude=delivery.latitude,
            longitude=delivery.longitude, fee=delivery_fee, courier=courier,
            status=Delivery.Status.ASSIGNED if courier else Delivery.Status.PENDING,
            assigned_at=timezone.now() if courier else None,
        )

    _sync_tickets(order)
    _attach_bill(order)
    recalculate(order)
    if table_session is not None:
        table_session.save(update_fields=["last_activity_at"])
    emit(order, "order.created")
    return order


def _lock(order: Order) -> Order:
    return Order.objects.select_for_update().select_related("restaurant__settings", "table").get(pk=order.pk)


@transaction.atomic
def add_items(order: Order, items: list[ItemInput], *, user=None) -> Order:
    order = _lock(order)
    if order.status in (OrderStatus.COMPLETED, OrderStatus.CANCELLED):
        raise BusinessRuleError("Cannot add items to a closed order.", code="order_closed")
    lines = price_items(order.restaurant, items, channel=order.source)
    created = _create_items(order, lines)
    if order.status == OrderStatus.READY:
        _set_status(order, OrderStatus.PREPARING, user, note="Items added")
    _sync_tickets(order)
    recalculate(order)
    if order.stock_consumed:
        from apps.inventory.services import consume_for_items

        consume_for_items(order, created, user=user)
    audit.record(restaurant=order.restaurant, action="order.add_items", entity=order, user=user,
                 summary=f"Added {len(lines)} line(s) to #{order.number}")
    emit(order, "order.updated")
    return order


@transaction.atomic
def replace_items(order: Order, items: list[ItemInput], *, user=None) -> Order:
    """Edits a not-yet-started order (held, pending or new)."""
    order = _lock(order)
    if order.status not in EDITABLE_STATUSES:
        raise BusinessRuleError("Order can no longer be edited; add items instead.", code="order_not_editable")
    lines = price_items(order.restaurant, items, channel=order.source)
    order.items.all().delete()
    order.tickets.all().delete()
    _create_items(order, lines)
    _sync_tickets(order)
    recalculate(order)
    audit.record(restaurant=order.restaurant, action="order.edit", entity=order, user=user,
                 summary=f"Edited #{order.number}")
    emit(order, "order.updated")
    return order


@transaction.atomic
def apply_discount(order: Order, percent: Decimal, *, user=None) -> Order:
    order = _lock(order)
    if order.status in (OrderStatus.COMPLETED, OrderStatus.CANCELLED):
        raise BusinessRuleError("Order is closed.", code="order_closed")
    if not (Decimal("0") <= percent <= Decimal("100")):
        raise BusinessRuleError("Discount must be between 0 and 100%.", code="invalid_discount")
    before = order.discount_percent
    order.discount_percent = percent
    order.save(update_fields=["discount_percent"])
    recalculate(order)
    audit.record(restaurant=order.restaurant, action="order.discount", entity=order, user=user,
                 changes={"discount_percent": [str(before), str(percent)]})
    emit(order, "order.updated")
    return order


def _set_status(order: Order, to_status: str, user=None, note: str = "") -> None:
    from_status = order.status
    if from_status == to_status:
        return
    order.status = to_status
    now = timezone.now()
    fields = ["status", "updated_at"]
    if to_status == OrderStatus.CONFIRMED and not order.accepted_at:
        order.accepted_at = now
        fields.append("accepted_at")
    if to_status == OrderStatus.READY:
        order.ready_at = now
        fields.append("ready_at")
    if to_status == OrderStatus.COMPLETED:
        order.completed_at = now
        fields.append("completed_at")
    order.save(update_fields=fields)
    _log_status(order, from_status, to_status, user, note)


@transaction.atomic
def send_to_kitchen(order: Order, *, user=None) -> Order:
    order = _lock(order)
    if order.status not in (OrderStatus.DRAFT, OrderStatus.PENDING_APPROVAL):
        raise BusinessRuleError("Order is already in the kitchen.", code="invalid_transition")
    _set_status(order, OrderStatus.NEW, user, note="Sent to kitchen")
    _sync_tickets(order)
    _attach_bill(order)
    recalculate(order)
    emit(order, "order.updated")
    return order


@transaction.atomic
def hold(order: Order, *, user=None) -> Order:
    order = _lock(order)
    if order.status != OrderStatus.NEW or order.tickets.exclude(status=OrderStatus.NEW).exists():
        raise BusinessRuleError("Only orders the kitchen has not started can be held.", code="invalid_transition")
    order.tickets.all().delete()
    order.items.update(kitchen_ticket=None)
    _set_status(order, OrderStatus.DRAFT, user, note="Held")
    emit(order, "order.updated")
    return order


def approve(order: Order, *, user=None) -> Order:
    if order.status != OrderStatus.PENDING_APPROVAL:
        raise BusinessRuleError("Order is not awaiting approval.", code="invalid_transition")
    return send_to_kitchen(order, user=user)


def _derive_order_status(tickets: list[KitchenTicket]) -> str:
    ranks = [RANK[t.status] for t in tickets]
    lowest = min(ranks)
    if lowest < RANK[OrderStatus.PREPARING] and max(ranks) >= RANK[OrderStatus.PREPARING]:
        return OrderStatus.PREPARING
    return KITCHEN_FLOW[lowest]


@transaction.atomic
def advance_kitchen(order: Order, to_status: str, *, station: str | None = None, user=None) -> Order:
    """Moves an order (or a single station's ticket) forward through the kitchen flow."""
    order = _lock(order)
    if to_status not in RANK or to_status == OrderStatus.NEW:
        raise BusinessRuleError("Invalid kitchen status.", code="invalid_transition")
    if order.status not in (*KITCHEN_STATUSES,):
        raise BusinessRuleError(f"Order is {order.get_status_display().lower()}.", code="invalid_transition")

    tickets = list(order.tickets.select_for_update())
    targets = [t for t in tickets if station is None or t.station == station]
    if not targets:
        raise BusinessRuleError("No ticket for this station.", code="ticket_not_found")

    now = timezone.now()
    for ticket in targets:
        if RANK[to_status] <= RANK[ticket.status]:
            continue
        if RANK[to_status] - RANK[ticket.status] > 1 and to_status != OrderStatus.COMPLETED:
            # Allow skipping straight to the next meaningful state only one step at a time,
            # except bumping (completing) which closes everything.
            if not (ticket.status == OrderStatus.NEW and to_status == OrderStatus.PREPARING):
                raise BusinessRuleError("Status must advance one step at a time.", code="invalid_transition")
        ticket.status = to_status
        if to_status == OrderStatus.PREPARING and not ticket.started_at:
            ticket.started_at = now
        if to_status == OrderStatus.READY:
            ticket.ready_at = now
        if to_status == OrderStatus.COMPLETED:
            ticket.bumped_at = now
        ticket.save()

    new_status = _derive_order_status(tickets)
    previous = order.status
    if RANK[new_status] >= RANK[OrderStatus.CONFIRMED] and not order.stock_consumed:
        from apps.inventory.services import consume_for_order

        consume_for_order(order, user=user)
    _set_status(order, new_status, user, note=f"Station {station}" if station else "")
    if previous != order.status:
        emit(order, "order.status_changed")
    return order


@transaction.atomic
def complete(order: Order, *, user=None) -> Order:
    order = _lock(order)
    if order.status == OrderStatus.COMPLETED:
        return order
    if order.status not in KITCHEN_STATUSES:
        raise BusinessRuleError("Order cannot be completed from its current status.", code="invalid_transition")
    return advance_kitchen(order, OrderStatus.COMPLETED, user=user)


@transaction.atomic
def cancel(order: Order, *, reason: str, user=None) -> Order:
    order = _lock(order)
    if order.status in (OrderStatus.CANCELLED, OrderStatus.COMPLETED):
        raise BusinessRuleError("Order is already closed.", code="order_closed")
    if not reason.strip():
        raise BusinessRuleError("A cancellation reason is required.", code="reason_required")
    if order.stock_consumed:
        from apps.inventory.services import reverse_consumption

        reverse_consumption(order, user=user)
    previous = order.status
    order.cancel_reason = reason[:255]
    order.cancelled_by = user
    order.save(update_fields=["cancel_reason", "cancelled_by"])
    _set_status(order, OrderStatus.CANCELLED, user, note=reason)
    order.tickets.update(status=OrderStatus.CANCELLED)
    if hasattr(order, "delivery"):
        order.delivery.status = Delivery.Status.FAILED
        order.delivery.save(update_fields=["status", "updated_at"])
    if order.bill_id:
        from apps.finance.services import recalculate_bill

        recalculate_bill(order.bill)
    audit.record(restaurant=order.restaurant, action="order.cancel", entity=order, user=user,
                 summary=f"Cancelled #{order.number} ({previous}): {reason}"[:255])
    emit(order, "order.status_changed")
    return order
