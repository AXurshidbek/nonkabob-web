from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.db.models import Count, DecimalField, ExpressionWrapper, F, Sum
from django.db.models.functions import Coalesce, ExtractHour, TruncDate
from django.utils import timezone

from apps.finance.models import Payment, Refund
from apps.inventory.models import Stock, StockMovement
from apps.orders.models import Order, OrderItem

ZERO = Decimal("0")
REVENUE_EXCLUDED = ("draft", "pending_approval", "cancelled")


def day_bounds(d: date) -> tuple[datetime, datetime]:
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(d, time.min), tz)
    return start, start + timedelta(days=1)


def range_bounds(start: date, end: date) -> tuple[datetime, datetime]:
    return day_bounds(start)[0], day_bounds(end)[1]


def revenue_orders(restaurant, start: datetime, end: datetime):
    return Order.objects.filter(restaurant=restaurant, created_at__gte=start, created_at__lt=end).exclude(
        status__in=REVENUE_EXCLUDED
    )


def _pct(current: Decimal, previous: Decimal) -> float | None:
    if not previous:
        return None
    return round(float((current - previous) / previous * 100), 1)


def dashboard(restaurant, d: date) -> dict:
    from apps.inventory.services import low_stock
    from apps.tables.models import Table

    start, end = day_bounds(d)
    prev_start, prev_end = day_bounds(d - timedelta(days=1))
    today = revenue_orders(restaurant, start, end)
    yesterday = revenue_orders(restaurant, prev_start, prev_end)
    agg = today.aggregate(revenue=Coalesce(Sum("total"), ZERO), orders=Count("id"))
    prev = yesterday.aggregate(revenue=Coalesce(Sum("total"), ZERO), orders=Count("id"))
    aov = (agg["revenue"] / agg["orders"]).quantize(Decimal("1")) if agg["orders"] else ZERO
    prev_aov = (prev["revenue"] / prev["orders"]) if prev["orders"] else ZERO

    tables = Table.objects.filter(restaurant=restaurant, is_active=True)
    active_tables = tables.filter(status="occupied").count()

    tz = timezone.get_current_timezone()
    hourly = {}
    for row in today.annotate(hour=ExtractHour("created_at", tzinfo=tz)).values("hour", "order_type").annotate(
        revenue=Sum("total")
    ):
        bucket = hourly.setdefault(row["hour"], {"hour": row["hour"], "dine_in": ZERO, "off_premise": ZERO})
        key = "dine_in" if row["order_type"] == "dine_in" else "off_premise"
        bucket[key] += row["revenue"] or ZERO

    recent = (Order.objects.filter(restaurant=restaurant).exclude(status="draft")
              .select_related("table").prefetch_related("items").order_by("-created_at")[:6])

    best = (
        OrderItem.objects.filter(order__in=today, is_voided=False)
        .values("product_id", "product_name", "product__image", "product__station")
        .annotate(qty=Sum("quantity"), revenue=Sum("line_total"))
        .order_by("-revenue")[:5]
    )
    low = low_stock(restaurant)
    return {
        "date": d,
        "revenue": agg["revenue"], "revenue_change": _pct(agg["revenue"], prev["revenue"]),
        "orders": agg["orders"], "orders_change": _pct(Decimal(agg["orders"]), Decimal(prev["orders"])),
        "average_order_value": aov, "aov_change": _pct(aov, prev_aov),
        "active_tables": active_tables, "total_tables": tables.count(),
        "pending_kitchen": Order.objects.filter(restaurant=restaurant,
                                                status__in=("pending_approval", "new", "confirmed")).count(),
        "delivery_orders": today.filter(order_type="delivery").count(),
        "active_deliveries": Order.objects.filter(restaurant=restaurant, order_type="delivery",
                                                  delivery__status__in=("pending", "assigned", "picked_up")).count(),
        "hourly": [hourly[h] for h in sorted(hourly)],
        "recent_orders": [
            {"id": o.id, "number": o.number, "order_type": o.order_type, "source": o.source, "status": o.status,
             "table": o.table.number if o.table_id else None, "customer_name": o.customer_name,
             "items_summary": ", ".join(f"{i.quantity}× {i.product_name}" for i in o.items.all()),
             "total": o.total, "created_at": o.created_at}
            for o in recent
        ],
        "best_sellers": [
            {"product_id": b["product_id"], "name": b["product_name"], "quantity": b["qty"], "revenue": b["revenue"],
             "image": b["product__image"], "station": b["product__station"]} for b in best
        ],
        "low_stock": [
            {"ingredient": s.ingredient.name, "warehouse": s.warehouse.name, "quantity": s.quantity,
             "unit": s.ingredient.unit, "threshold": s.ingredient.low_stock_threshold}
            for s in low[:5]
        ],
        "low_stock_critical": sum(1 for s in low if s.quantity <= s.ingredient.low_stock_threshold / 2),
    }


def sales(restaurant, start: date, end: date) -> dict:
    s, e = range_bounds(start, end)
    qs = revenue_orders(restaurant, s, e)
    tz = timezone.get_current_timezone()
    by_day = list(qs.annotate(day=TruncDate("created_at", tzinfo=tz)).values("day").annotate(
        revenue=Sum("total"), orders=Count("id"), discounts=Sum("discount_amount"),
        service=Sum("service_charge_amount"),
    ).order_by("day"))
    by_type = list(qs.values("order_type").annotate(revenue=Sum("total"), orders=Count("id")).order_by("-revenue"))
    by_source = list(qs.values("source").annotate(revenue=Sum("total"), orders=Count("id")).order_by("-revenue"))
    totals = qs.aggregate(revenue=Coalesce(Sum("total"), ZERO), orders=Count("id"),
                          discounts=Coalesce(Sum("discount_amount"), ZERO),
                          service=Coalesce(Sum("service_charge_amount"), ZERO),
                          tax=Coalesce(Sum("tax_amount"), ZERO))
    cancelled = Order.objects.filter(restaurant=restaurant, created_at__gte=s, created_at__lt=e,
                                     status="cancelled").aggregate(n=Count("id"), v=Coalesce(Sum("total"), ZERO))
    return {"totals": {**totals, "cancelled_orders": cancelled["n"], "cancelled_value": cancelled["v"]},
            "by_day": by_day, "by_type": by_type, "by_source": by_source}


def products(restaurant, start: date, end: date) -> list[dict]:
    s, e = range_bounds(start, end)
    rows = (
        OrderItem.objects.filter(order__restaurant=restaurant, order__created_at__gte=s, order__created_at__lt=e,
                                 is_voided=False)
        .exclude(order__status__in=REVENUE_EXCLUDED)
        .values("product_id", "product_name", "product__category__name")
        .annotate(quantity=Sum("quantity"), revenue=Sum("line_total"), orders=Count("order", distinct=True))
        .order_by("-revenue")
    )
    return list(rows)


def payments(restaurant, start: date, end: date) -> dict:
    s, e = range_bounds(start, end)
    pays = Payment.objects.filter(restaurant=restaurant, created_at__gte=s, created_at__lt=e, status="completed")
    refunds = Refund.objects.filter(restaurant=restaurant, created_at__gte=s, created_at__lt=e)
    return {
        "by_method": list(pays.values("method__name", "method__kind").annotate(total=Sum("amount"),
                                                                                count=Count("id")).order_by("-total")),
        "total_collected": pays.aggregate(t=Coalesce(Sum("amount"), ZERO))["t"],
        "total_refunded": refunds.aggregate(t=Coalesce(Sum("amount"), ZERO))["t"],
        "refunds": list(refunds.values("payment__method__name").annotate(total=Sum("amount"), count=Count("id"))),
    }


def inventory(restaurant, start: date, end: date) -> dict:
    s, e = range_bounds(start, end)
    value_expr = ExpressionWrapper(F("quantity") * F("ingredient__cost_per_unit"),
                                   output_field=DecimalField(max_digits=18, decimal_places=2))
    stock_value = Stock.objects.filter(restaurant=restaurant).aggregate(v=Coalesce(Sum(value_expr), ZERO))["v"]
    movements = (StockMovement.objects.filter(restaurant=restaurant, created_at__gte=s, created_at__lt=e)
                 .values("ingredient__name", "ingredient__unit", "kind").annotate(quantity=Sum("quantity"))
                 .order_by("ingredient__name"))
    return {"stock_value": stock_value, "movements": list(movements)}


def employees(restaurant, start: date, end: date) -> list[dict]:
    s, e = range_bounds(start, end)
    orders = (revenue_orders(restaurant, s, e).filter(created_by__isnull=False)
              .values("created_by_id", "created_by__first_name", "created_by__last_name", "created_by__username")
              .annotate(orders=Count("id"), revenue=Sum("total")))
    pays = {r["received_by_id"]: r for r in Payment.objects.filter(
        restaurant=restaurant, created_at__gte=s, created_at__lt=e, status="completed"
    ).values("received_by_id").annotate(collected=Sum("amount"), payments=Count("id"))}
    result = []
    for row in orders:
        p = pays.get(row["created_by_id"], {})
        name = f"{row['created_by__first_name']} {row['created_by__last_name']}".strip()
        result.append({"user_id": row["created_by_id"], "name": name or row["created_by__username"],
                       "orders": row["orders"], "revenue": row["revenue"],
                       "payments": p.get("payments", 0), "collected": p.get("collected", ZERO)})
    return sorted(result, key=lambda r: r["revenue"] or ZERO, reverse=True)


