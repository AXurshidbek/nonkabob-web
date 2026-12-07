"""Stock operations. Every quantity change writes a StockMovement under a row lock."""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.sequences import next_number

from .models import Ingredient, Purchase, RecipeItem, Stock, StockMovement, Warehouse

ZERO = Decimal("0")


def default_warehouse(restaurant) -> Warehouse | None:
    settings = restaurant.settings
    if settings.default_warehouse_id:
        return settings.default_warehouse
    return Warehouse.objects.filter(restaurant=restaurant, is_active=True).order_by("id").first()


def _apply(restaurant, warehouse: Warehouse, ingredient: Ingredient, delta: Decimal, kind: str, *,
           user=None, order=None, purchase=None, unit_cost=None, expiry_date=None, note: str = "",
           allow_negative: bool | None = None) -> StockMovement:
    stock, _ = Stock.objects.select_for_update().get_or_create(
        restaurant=restaurant, warehouse=warehouse, ingredient=ingredient
    )
    new_qty = stock.quantity + delta
    if allow_negative is None:
        allow_negative = restaurant.settings.allow_negative_stock
    if new_qty < 0 and not allow_negative:
        raise BusinessRuleError(
            f"Insufficient stock of {ingredient.name}.", code="insufficient_stock",
            details={"ingredient": ingredient.name, "available": str(stock.quantity), "required": str(-delta)},
        )
    stock.quantity = new_qty
    stock.save(update_fields=["quantity", "updated_at"])
    return StockMovement.objects.create(
        restaurant=restaurant, warehouse=warehouse, ingredient=ingredient, kind=kind, quantity=delta,
        balance_after=new_qty, unit_cost=unit_cost, order=order, purchase=purchase, expiry_date=expiry_date,
        note=note[:255], created_by=user,
    )


def _requirements(items) -> dict[int, Decimal]:
    needed: dict[int, Decimal] = defaultdict(lambda: ZERO)
    product_ids = {i.product_id for i in items}
    recipes = defaultdict(list)
    for r in RecipeItem.objects.filter(product_id__in=product_ids):
        recipes[r.product_id].append(r)
    for item in items:
        if item.is_voided:
            continue
        lines = recipes.get(item.product_id, [])
        specific = [r for r in lines if r.variant_id and r.variant_id == item.variant_id]
        generic = [r for r in lines if r.variant_id is None]
        for r in specific or generic:
            needed[r.ingredient_id] += r.quantity * item.quantity
    return needed


@transaction.atomic
def consume_for_items(order, items, *, user=None) -> list[StockMovement]:
    warehouse = default_warehouse(order.restaurant)
    if warehouse is None:
        return []
    movements = []
    ingredients = Ingredient.objects.in_bulk(list(_requirements(items).keys()))
    # Lock in a stable order to avoid deadlocks between concurrent orders.
    for ingredient_id, qty in sorted(_requirements(items).items()):
        movements.append(_apply(order.restaurant, warehouse, ingredients[ingredient_id], -qty,
                                StockMovement.Kind.CONSUMPTION, user=user, order=order,
                                note=f"Order #{order.number}"))
    return movements


@transaction.atomic
def consume_for_order(order, *, user=None) -> list[StockMovement]:
    if order.stock_consumed:
        return []
    movements = consume_for_items(order, list(order.items.all()), user=user)
    order.stock_consumed = True
    order.save(update_fields=["stock_consumed"])
    if movements:
        from .tasks import scan_low_stock

        transaction.on_commit(lambda: scan_low_stock.delay(order.restaurant_id))
    return movements


@transaction.atomic
def reverse_consumption(order, *, user=None) -> None:
    for movement in StockMovement.objects.filter(order=order, kind=StockMovement.Kind.CONSUMPTION):
        _apply(order.restaurant, movement.warehouse, movement.ingredient, -movement.quantity,
               StockMovement.Kind.CONSUMPTION_REVERSAL, user=user, order=order,
               note=f"Reversal for cancelled order #{order.number}", allow_negative=True)
    order.stock_consumed = False
    order.save(update_fields=["stock_consumed"])


@transaction.atomic
def adjust(restaurant, *, warehouse: Warehouse, ingredient: Ingredient, quantity: Decimal, kind: str,
           note: str, user) -> StockMovement:
    if kind not in (StockMovement.Kind.ADJUSTMENT, StockMovement.Kind.WASTE):
        raise BusinessRuleError("Unsupported adjustment kind.", code="invalid_kind")
    if kind == StockMovement.Kind.WASTE and quantity > 0:
        quantity = -quantity
    if not note.strip():
        raise BusinessRuleError("A note is required for manual adjustments.", code="note_required")
    movement = _apply(restaurant, warehouse, ingredient, quantity, kind, user=user, note=note)
    audit.record(restaurant=restaurant, action=f"stock.{kind}", entity=movement, user=user,
                 summary=f"{ingredient.name} {quantity:+} ({note})"[:255])
    return movement


@transaction.atomic
def transfer(restaurant, *, source: Warehouse, target: Warehouse, ingredient: Ingredient, quantity: Decimal,
             user, note: str = "") -> None:
    if source.pk == target.pk or quantity <= 0:
        raise BusinessRuleError("Invalid transfer.", code="invalid_transfer")
    first, second = sorted([source, target], key=lambda w: w.pk)
    Stock.objects.select_for_update().filter(warehouse__in=[first, second], ingredient=ingredient).exists()
    _apply(restaurant, source, ingredient, -quantity, StockMovement.Kind.TRANSFER_OUT, user=user, note=note)
    _apply(restaurant, target, ingredient, quantity, StockMovement.Kind.TRANSFER_IN, user=user, note=note)


def next_purchase_number(restaurant) -> int:
    return next_number(restaurant, "purchase")


@transaction.atomic
def receive_purchase(purchase: Purchase, *, user) -> Purchase:
    purchase = Purchase.objects.select_for_update().get(pk=purchase.pk)
    if purchase.status in (Purchase.Status.RECEIVED, Purchase.Status.CANCELLED):
        raise BusinessRuleError(f"Purchase is already {purchase.status}.", code="invalid_transition")
    items = list(purchase.items.select_related("ingredient"))
    if not items:
        raise BusinessRuleError("Purchase has no items.", code="empty_purchase")
    for item in items:
        _apply(purchase.restaurant, purchase.warehouse, item.ingredient, item.quantity,
               StockMovement.Kind.PURCHASE, user=user, purchase=purchase, unit_cost=item.unit_cost,
               expiry_date=item.expiry_date, note=f"PO #{purchase.number}")
        ingredient = item.ingredient
        ingredient.cost_per_unit = item.unit_cost
        ingredient.save(update_fields=["cost_per_unit", "updated_at"])
    purchase.status = Purchase.Status.RECEIVED
    purchase.received_at = timezone.now()
    purchase.save(update_fields=["status", "received_at", "updated_at"])
    audit.record(restaurant=purchase.restaurant, action="purchase.receive", entity=purchase, user=user,
                 summary=f"PO #{purchase.number} received")
    return purchase


def low_stock(restaurant):
    """[(ingredient, warehouse, quantity)] where on-hand ≤ threshold."""
    rows = []
    stocks = Stock.objects.filter(restaurant=restaurant, ingredient__is_active=True).select_related(
        "ingredient", "warehouse"
    )
    for s in stocks:
        if s.ingredient.low_stock_threshold and s.quantity <= s.ingredient.low_stock_threshold:
            rows.append(s)
    return sorted(rows, key=lambda s: (s.quantity / s.ingredient.low_stock_threshold))
