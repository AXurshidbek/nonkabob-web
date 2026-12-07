from __future__ import annotations

import secrets

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.realtime.broadcast import publish, restaurant_group

from .models import QRCode, SessionGuest, Table, TableSession, hash_token


class GuestAccessError(BusinessRuleError):
    status_code = 403


def _table_event(table: Table, event: str = "table.updated") -> None:
    publish(restaurant_group(table.restaurant_id), event, {"id": table.id, "status": table.status})


@transaction.atomic
def open_session(table: Table, *, waiter=None, guests_count: int = 0) -> TableSession:
    table = Table.objects.select_for_update().get(pk=table.pk)
    if not table.is_active:
        raise BusinessRuleError("Table is not active.", code="table_inactive")
    if table.merged_into_id:
        table = Table.objects.select_for_update().get(pk=table.merged_into_id)
    session = TableSession.objects.filter(table=table, status=TableSession.Status.OPEN).first()
    if session:
        return session
    try:
        with transaction.atomic():
            session = TableSession.objects.create(restaurant=table.restaurant, table=table, waiter=waiter,
                                                  guests_count=guests_count)
    except IntegrityError:
        return TableSession.objects.get(table=table, status=TableSession.Status.OPEN)
    table.status = Table.Status.OCCUPIED
    table.save(update_fields=["status", "updated_at"])
    _table_event(table)
    return session


@transaction.atomic
def close_session(session: TableSession, *, user=None, force: bool = False) -> TableSession:
    from apps.finance.models import Bill
    from apps.orders.models import OPEN_STATUSES

    session = TableSession.objects.select_for_update().select_related("table").get(pk=session.pk)
    if session.status == TableSession.Status.CLOSED:
        return session
    bill = session.bills.exclude(status=Bill.Status.VOID).first()
    if not force:
        if bill and bill.balance_due > 0:
            raise BusinessRuleError("Table bill has an unpaid balance.", code="unpaid_bill",
                                    details={"balance_due": str(bill.balance_due)})
        if session.orders.filter(status__in=OPEN_STATUSES).exclude(status="draft").exists() and not bill:
            raise BusinessRuleError("Table has open orders.", code="open_orders")
    session.status = TableSession.Status.CLOSED
    session.closed_at = timezone.now()
    session.save(update_fields=["status", "closed_at", "updated_at"])
    table = session.table
    table.status = Table.Status.CLEANING
    table.save(update_fields=["status", "updated_at"])
    Table.objects.filter(merged_into=table).update(merged_into=None, status=Table.Status.CLEANING)
    if user is not None:
        audit.record(restaurant=session.restaurant, action="table.close_session", entity=session, user=user,
                     summary=f"Closed table {table.number}" + (" (forced)" if force else ""))
    _table_event(table)
    return session


@transaction.atomic
def transfer_session(session: TableSession, target: Table, *, user=None) -> TableSession:
    session = TableSession.objects.select_for_update().select_related("table").get(pk=session.pk)
    if session.status != TableSession.Status.OPEN:
        raise BusinessRuleError("Session is closed.", code="session_closed")
    target = Table.objects.select_for_update().get(pk=target.pk)
    if target.restaurant_id != session.restaurant_id:
        raise BusinessRuleError("Table not found.", code="table_not_found")
    if TableSession.objects.filter(table=target, status=TableSession.Status.OPEN).exists():
        raise BusinessRuleError("Target table is occupied. Use merge instead.", code="table_occupied")
    source = session.table
    session.table = target
    session.save(update_fields=["table", "updated_at"])
    session.orders.update(table=target)
    source.status = Table.Status.CLEANING
    source.save(update_fields=["status", "updated_at"])
    target.status = Table.Status.OCCUPIED
    target.save(update_fields=["status", "updated_at"])
    audit.record(restaurant=session.restaurant, action="table.transfer", entity=session, user=user,
                 summary=f"Table {source.number} → {target.number}")
    _table_event(source)
    _table_event(target)
    return session


@transaction.atomic
def merge_sessions(source: TableSession, target: TableSession, *, user=None) -> TableSession:
    """Moves all orders of `source` into `target`; the source table joins the target table."""
    from apps.finance.models import Bill
    from apps.finance.services import bill_for_session, recalculate_bill

    if source.pk == target.pk:
        raise BusinessRuleError("Cannot merge a table with itself.", code="invalid_merge")
    source = TableSession.objects.select_for_update().select_related("table").get(pk=source.pk)
    target = TableSession.objects.select_for_update().select_related("table").get(pk=target.pk)
    if source.restaurant_id != target.restaurant_id:
        raise BusinessRuleError("Session not found.", code="session_not_found")
    if TableSession.Status.CLOSED in (source.status, target.status):
        raise BusinessRuleError("Both tables must be open.", code="session_closed")

    source_bill = source.bills.exclude(status=Bill.Status.VOID).first()
    if source_bill and source_bill.payments.filter(status="completed").exists():
        raise BusinessRuleError("Source table already has payments; settle it separately.", code="bill_has_payments")

    target_bill = bill_for_session(target)
    source.orders.update(table_session=target, table=target.table, bill=target_bill)
    if source_bill:
        source_bill.status = Bill.Status.VOID
        source_bill.save(update_fields=["status", "updated_at"])
    recalculate_bill(target_bill)

    source.status = TableSession.Status.CLOSED
    source.closed_at = timezone.now()
    source.save(update_fields=["status", "closed_at", "updated_at"])
    source.guests.update(session=target)
    source.table.merged_into = target.table
    source.table.status = Table.Status.OCCUPIED
    source.table.save(update_fields=["merged_into", "status", "updated_at"])
    target.guests_count += source.guests_count
    target.save(update_fields=["guests_count", "updated_at"])
    audit.record(restaurant=target.restaurant, action="table.merge", entity=target, user=user,
                 summary=f"Merged table {source.table.number} into {target.table.number}")
    _table_event(source.table)
    _table_event(target.table)
    return target


@transaction.atomic
def regenerate_qr(table: Table, *, user=None) -> QRCode:
    now = timezone.now()
    QRCode.objects.filter(table=table, is_active=True).update(is_active=False, revoked_at=now, revoked_by=user)
    qr = QRCode.objects.create(restaurant=table.restaurant, table=table)
    audit.record(restaurant=table.restaurant, action="qr.regenerate", entity=table, user=user,
                 summary=f"QR regenerated for table {table.number}")
    return qr


@transaction.atomic
def revoke_qr(table: Table, *, user=None) -> None:
    QRCode.objects.filter(table=table, is_active=True).update(is_active=False, revoked_at=timezone.now(),
                                                              revoked_by=user)
    audit.record(restaurant=table.restaurant, action="qr.revoke", entity=table, user=user,
                 summary=f"QR revoked for table {table.number}")


def resolve_qr(qr_token: str) -> QRCode:
    qr = (
        QRCode.objects.select_related("table__area", "restaurant__settings")
        .filter(token=qr_token, is_active=True, table__is_active=True, restaurant__is_active=True)
        .first()
    )
    if qr is None:
        raise GuestAccessError("This QR code is not valid.", code="invalid_qr")
    if not qr.restaurant.settings.qr_ordering_enabled:
        raise GuestAccessError("QR ordering is currently unavailable.", code="qr_disabled")
    return qr


@transaction.atomic
def join_session(qr_token: str) -> tuple[QRCode, TableSession, str]:
    """Opens (or joins) the table's session and issues a new guest token (returned once)."""
    qr = resolve_qr(qr_token)
    session = open_session(qr.table)
    raw = secrets.token_urlsafe(32)
    count = session.guests.count()
    SessionGuest.objects.create(session=session, token_hash=hash_token(raw), label=f"Guest {count + 1}")
    if session.guests_count < count + 1:
        session.guests_count = count + 1
        session.save(update_fields=["guests_count", "last_activity_at"])
    return qr, session, raw


def resolve_guest(qr_token: str, guest_token: str | None) -> tuple[QRCode, TableSession, SessionGuest]:
    """Guests may only see the *currently open* session they joined."""
    qr = resolve_qr(qr_token)
    if not guest_token:
        raise GuestAccessError("Join the table first.", code="guest_token_required")
    guest = SessionGuest.objects.select_related("session__table").filter(token_hash=hash_token(guest_token)).first()
    if guest is None:
        raise GuestAccessError("Session not found.", code="invalid_guest_token")
    session = guest.session
    if session.status != TableSession.Status.OPEN:
        raise GuestAccessError("This table session has ended.", code="session_closed")
    table = session.table
    if table.id != qr.table_id and table.id != (qr.table.merged_into_id or -1):
        raise GuestAccessError("Session does not belong to this table.", code="session_mismatch")
    return qr, session, guest
