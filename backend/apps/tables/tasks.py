from datetime import timedelta

from celery import shared_task
from django.conf import settings
from django.utils import timezone


@shared_task
def expire_idle_sessions() -> int:
    """Closes open sessions with no orders that have been idle beyond the configured window."""
    from .models import TableSession
    from .services import close_session

    cutoff = timezone.now() - timedelta(hours=settings.TABLE_SESSION_IDLE_HOURS)
    closed = 0
    for session in TableSession.objects.filter(status="open", last_activity_at__lt=cutoff, orders__isnull=True):
        close_session(session, force=True)
        closed += 1
    return closed
