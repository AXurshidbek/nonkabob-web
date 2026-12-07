from django.db import transaction

from .models import OrderNumberSequence


def next_number(restaurant, scope: str) -> int:
    """Gap-free per-restaurant counter. Must be called inside a transaction."""
    with transaction.atomic():
        seq, _ = OrderNumberSequence.objects.select_for_update().get_or_create(
            restaurant=restaurant, scope=scope
        )
        seq.last_value += 1
        seq.save(update_fields=["last_value"])
        return seq.last_value
