"""Publishes domain events to WebSocket groups after the DB transaction commits."""
import json
import logging

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction

logger = logging.getLogger(__name__)


def restaurant_group(restaurant_id: int) -> str:
    return f"restaurant.{restaurant_id}"


def session_group(session_id: int) -> str:
    return f"table_session.{session_id}"


def publish(group: str, event: str, payload: dict) -> None:
    data = json.loads(json.dumps(payload, cls=DjangoJSONEncoder))

    def _send():
        layer = get_channel_layer()
        if layer is None:
            return
        try:
            async_to_sync(layer.group_send)(group, {"type": "domain.event", "event": event, "payload": data})
        except Exception:  # realtime is best-effort; never break the business transaction
            logger.exception("Failed to publish %s to %s", event, group)

    transaction.on_commit(_send)
