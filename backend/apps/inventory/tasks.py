from celery import shared_task


@shared_task
def scan_low_stock(restaurant_id: int | None = None) -> int:
    """Creates one unread notification per low-stock ingredient (deduplicated)."""
    from apps.core.models import Notification, Restaurant

    from .services import low_stock

    created = 0
    restaurants = Restaurant.objects.filter(is_active=True)
    if restaurant_id:
        restaurants = restaurants.filter(id=restaurant_id)
    for restaurant in restaurants:
        for stock in low_stock(restaurant):
            key = f"low_stock:{stock.warehouse_id}:{stock.ingredient_id}"
            if Notification.objects.filter(restaurant=restaurant, dedupe_key=key, read_at__isnull=True).exists():
                continue
            Notification.objects.create(
                restaurant=restaurant, module="inventory", kind="low_stock",
                level=Notification.Level.CRITICAL if stock.quantity <= 0 else Notification.Level.WARNING,
                title=f"Low stock: {stock.ingredient.name}",
                body=f"{stock.quantity} {stock.ingredient.unit} left in {stock.warehouse.name} "
                     f"(min {stock.ingredient.low_stock_threshold}).",
                data={"ingredient_id": stock.ingredient_id, "warehouse_id": stock.warehouse_id},
                dedupe_key=key,
            )
            created += 1
    return created
