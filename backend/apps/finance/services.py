"""Bills, payments, refunds, invoices and cashier shifts."""
from __future__ import annotations

from decimal import ROUND_DOWN, Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.realtime.broadcast import publish, restaurant_group, session_group
from apps.core.sequences import next_number

from .models import Bill, CashAccount, CashierShift, CashTransaction, Invoice, Payment, PaymentMethod, Refund

ZERO = Decimal("0")


def bill_for_session(session) -> Bill:
    bill = Bill.objects.filter(table_session=session).exclude(status=Bill.Status.VOID).first()
    if bill:
        return bill
    return Bill.objects.create(restaurant=session.restaurant, table_session=session,
                               number=next_number(session.restaurant, "bill"))


def bill_for_order(order) -> Bill:
    if order.table_session_id:
        return bill_for_session(order.table_session)
    return Bill.objects.create(restaurant=order.restaurant, number=next_number(order.restaurant, "bill"))


def recalculate_bill(bill: Bill) -> Bill:
    bill = Bill.objects.select_for_update().get(pk=bill.pk)
    agg = bill.orders.exclude(status__in=("cancelled", "draft")).aggregate(
        subtotal=Sum("subtotal"), discount=Sum("discount_amount"), service=Sum("service_charge_amount"),
        tax=Sum("tax_amount"), delivery=Sum("delivery_fee"), total=Sum("total"),
    )
    bill.subtotal = agg["subtotal"] or ZERO
    bill.discount_amount = agg["discount"] or ZERO
    bill.service_charge_amount = agg["service"] or ZERO
    bill.tax_amount = agg["tax"] or ZERO
    bill.delivery_fee = agg["delivery"] or ZERO
    bill.total = agg["total"] or ZERO
    _refresh_status(bill)
    bill.save()
    return bill


def _refresh_status(bill: Bill) -> None:
    if bill.status == Bill.Status.VOID:
        return
    net_paid = bill.paid_amount - bill.refunded_amount
    if bill.total > 0 and net_paid >= bill.total:
        bill.status = Bill.Status.PAID
        bill.closed_at = bill.closed_at or timezone.now()
    elif net_paid > 0:
        bill.status = Bill.Status.PARTIALLY_PAID
        bill.closed_at = None
    else:
        bill.status = Bill.Status.OPEN
        bill.closed_at = None


def _emit_bill(bill: Bill) -> None:
    payload = {"id": bill.id, "status": bill.status, "balance_due": str(bill.balance_due),
               "table_session_id": bill.table_session_id}
    publish(restaurant_group(bill.restaurant_id), "bill.updated", payload)
    if bill.table_session_id:
        publish(session_group(bill.table_session_id), "bill.updated", payload)


def current_shift(restaurant, user=None) -> CashierShift | None:
    qs = CashierShift.objects.filter(restaurant=restaurant, status=CashierShift.Status.OPEN)
    if user is not None:
        own = qs.filter(opened_by=user).first()
        if own:
            return own
    return qs.first()


@transaction.atomic
def record_payment(bill: Bill, *, method: PaymentMethod, amount: Decimal, idempotency_key: str, user,
                   tendered: Decimal | None = None, payer_label: str = "", reference: str = "",
                   allocations: list[tuple] | None = None) -> Payment:
    if not idempotency_key:
        raise BusinessRuleError("Idempotency-Key is required for payments.", code="idempotency_key_required")
    existing = Payment.objects.filter(restaurant=bill.restaurant, idempotency_key=idempotency_key).first()
    if existing:
        if existing.bill_id != bill.id or existing.amount != amount:
            raise BusinessRuleError("Idempotency key reused with different parameters.", code="idempotency_conflict")
        return existing

    bill = Bill.objects.select_for_update().get(pk=bill.pk)
    if bill.status in (Bill.Status.VOID, Bill.Status.PAID):
        raise BusinessRuleError(f"Bill is {bill.status}.", code="bill_closed")
    if method.restaurant_id != bill.restaurant_id or not method.is_active:
        raise BusinessRuleError("Payment method not available.", code="invalid_method")
    if amount <= 0:
        raise BusinessRuleError("Amount must be positive.", code="invalid_amount")
    if amount > bill.balance_due:
        raise BusinessRuleError("Amount exceeds the balance due.", code="overpayment",
                                details={"balance_due": str(bill.balance_due)})

    shift = None
    change = ZERO
    if method.kind == PaymentMethod.Kind.CASH:
        shift = current_shift(bill.restaurant, user)
        if shift is None:
            raise BusinessRuleError("Open a cashier shift before accepting cash.", code="shift_required")
        if tendered is not None:
            if tendered < amount:
                raise BusinessRuleError("Tendered cash is less than the amount.", code="insufficient_tender")
            change = tendered - amount

    payment = Payment.objects.create(
        restaurant=bill.restaurant, bill=bill, method=method, amount=amount, tendered=tendered,
        change_given=change, payer_label=payer_label[:60], reference=reference[:120],
        idempotency_key=idempotency_key, shift=shift, received_by=user,
    )
    if allocations:
        from apps.orders.models import OrderItem

        from .models import PaymentAllocation

        item_ids = [item_id for item_id, _ in allocations]
        valid = set(OrderItem.objects.filter(id__in=item_ids, order__bill=bill).values_list("id", flat=True))
        if valid != set(item_ids):
            raise BusinessRuleError("Allocation references items outside this bill.", code="invalid_allocation")
        PaymentAllocation.objects.bulk_create(
            [PaymentAllocation(payment=payment, order_item_id=i, amount=a) for i, a in allocations]
        )

    if shift is not None:
        _cash_move(shift, CashTransaction.Kind.SALE, amount, user, payment=payment,
                   note=f"Bill #{bill.number}")

    bill.paid_amount += amount
    _refresh_status(bill)
    bill.save()
    audit.record(restaurant=bill.restaurant, action="payment.create", entity=payment, user=user,
                 summary=f"{method.name} {amount} on bill #{bill.number}")

    if bill.status == Bill.Status.PAID and bill.table_session_id:
        from apps.tables.services import close_session

        close_session(bill.table_session, user=user)
    _emit_bill(bill)
    return payment


@transaction.atomic
def refund_payment(payment: Payment, *, amount: Decimal, reason: str, idempotency_key: str, user) -> Refund:
    if not idempotency_key:
        raise BusinessRuleError("Idempotency-Key is required for refunds.", code="idempotency_key_required")
    existing = Refund.objects.filter(restaurant=payment.restaurant, idempotency_key=idempotency_key).first()
    if existing:
        return existing
    payment = Payment.objects.select_for_update().select_related("method", "bill").get(pk=payment.pk)
    if payment.status != Payment.Status.COMPLETED:
        raise BusinessRuleError("Payment is voided.", code="payment_voided")
    if not reason.strip():
        raise BusinessRuleError("A refund reason is required.", code="reason_required")
    if amount <= 0 or amount > payment.refundable_amount:
        raise BusinessRuleError("Refund amount exceeds the refundable amount.", code="invalid_amount",
                                details={"refundable": str(payment.refundable_amount)})
    shift = None
    if payment.method.kind == PaymentMethod.Kind.CASH:
        shift = current_shift(payment.restaurant, user)
        if shift is None:
            raise BusinessRuleError("Open a cashier shift to refund cash.", code="shift_required")
    refund = Refund.objects.create(restaurant=payment.restaurant, payment=payment, amount=amount,
                                   reason=reason[:255], shift=shift, created_by=user,
                                   idempotency_key=idempotency_key)
    if shift is not None:
        _cash_move(shift, CashTransaction.Kind.REFUND, -amount, user, refund=refund,
                   note=f"Refund bill #{payment.bill.number}")
    bill = Bill.objects.select_for_update().get(pk=payment.bill_id)
    bill.refunded_amount += amount
    _refresh_status(bill)
    bill.save()
    audit.record(restaurant=payment.restaurant, action="refund.create", entity=refund, user=user,
                 summary=f"Refund {amount} on bill #{bill.number}: {reason}"[:255])
    _emit_bill(bill)
    return refund


def split_equal(bill: Bill, parts: int) -> list[Decimal]:
    if parts < 2 or parts > 50:
        raise BusinessRuleError("Split into 2–50 parts.", code="invalid_split")
    due = bill.balance_due
    share = (due / parts).quantize(Decimal("0.01"), rounding=ROUND_DOWN)
    shares = [share] * parts
    shares[-1] = due - share * (parts - 1)
    return shares


def split_by_items(bill: Bill, groups: list[list[int]]) -> list[dict]:
    """Amount each group owes for its items, including its proportional share of charges."""
    from apps.orders.models import OrderItem

    items = {i.id: i for i in OrderItem.objects.filter(order__bill=bill, is_voided=False)
             .exclude(order__status__in=("cancelled", "draft"))}
    seen: set[int] = set()
    for group in groups:
        for item_id in group:
            if item_id not in items:
                raise BusinessRuleError("Item does not belong to this bill.", code="invalid_split")
            if item_id in seen:
                raise BusinessRuleError("Each item may appear in only one group.", code="invalid_split")
            seen.add(item_id)
    if not bill.subtotal:
        return []
    factor = bill.total / bill.subtotal
    result = []
    for idx, group in enumerate(groups, start=1):
        base = sum((items[i].line_total for i in group), ZERO)
        result.append({
            "group": idx,
            "item_ids": group,
            "items_subtotal": str(base),
            "amount": str((base * factor).quantize(Decimal("0.01"))),
            "allocations": [[i, str((items[i].line_total * factor).quantize(Decimal("0.01")))] for i in group],
        })
    return result


@transaction.atomic
def issue_invoice(bill: Bill, *, customer_name: str = "", customer_tax_id: str = "", user=None) -> Invoice:
    if hasattr(bill, "invoice"):
        return bill.invoice
    if bill.status == Bill.Status.VOID:
        raise BusinessRuleError("Cannot invoice a void bill.", code="bill_void")
    lines = []
    for order in bill.orders.exclude(status__in=("cancelled", "draft")).prefetch_related("items"):
        for item in order.items.filter(is_voided=False):
            lines.append({"order": order.number, "name": item.product_name, "variant": item.variant_name,
                          "addons": item.addons, "quantity": item.quantity, "unit_price": str(item.unit_price),
                          "line_total": str(item.line_total)})
    snapshot = {
        "lines": lines,
        "subtotal": str(bill.subtotal), "discount": str(bill.discount_amount),
        "service_charge": str(bill.service_charge_amount), "tax": str(bill.tax_amount),
        "delivery_fee": str(bill.delivery_fee), "total": str(bill.total), "paid": str(bill.paid_amount),
        "currency": bill.restaurant.settings.currency,
        "payments": [{"method": p.method.name, "amount": str(p.amount)} for p in bill.payments.all()],
    }
    seq = next_number(bill.restaurant, "invoice")
    invoice = Invoice.objects.create(
        restaurant=bill.restaurant, bill=bill, number=f"INV-{timezone.now():%Y}-{seq:06d}",
        customer_name=customer_name[:160], customer_tax_id=customer_tax_id[:40], snapshot=snapshot,
    )
    audit.record(restaurant=bill.restaurant, action="invoice.issue", entity=invoice, user=user,
                 summary=invoice.number)
    return invoice


# --- Cashier shifts ---------------------------------------------------------
def _cash_move(shift: CashierShift, kind: str, amount: Decimal, user, *, payment=None, refund=None,
               note: str = "") -> CashTransaction:
    account = CashAccount.objects.select_for_update().get(pk=shift.cash_account_id)
    account.balance += amount
    account.save(update_fields=["balance", "updated_at"])
    return CashTransaction.objects.create(restaurant=shift.restaurant, cash_account=account, shift=shift,
                                          kind=kind, amount=amount, payment=payment, refund=refund,
                                          note=note[:255], created_by=user)


@transaction.atomic
def open_shift(restaurant, *, cash_account: CashAccount, opening_balance: Decimal, user,
               terminal: str = "POS #1") -> CashierShift:
    if cash_account.restaurant_id != restaurant.id:
        raise BusinessRuleError("Cash account not found.", code="not_found")
    if CashierShift.objects.filter(cash_account=cash_account, status=CashierShift.Status.OPEN).exists():
        raise BusinessRuleError("This cash drawer already has an open shift.", code="shift_open")
    if opening_balance < 0:
        raise BusinessRuleError("Opening balance cannot be negative.", code="invalid_amount")
    shift = CashierShift.objects.create(restaurant=restaurant, number=next_number(restaurant, "shift"),
                                        cash_account=cash_account, terminal=terminal[:40], opened_by=user,
                                        opening_balance=opening_balance)
    # The drawer's counted opening cash becomes the account balance for this shift.
    account = CashAccount.objects.select_for_update().get(pk=cash_account.pk)
    CashTransaction.objects.create(restaurant=restaurant, cash_account=account, shift=shift,
                                   kind=CashTransaction.Kind.OPENING, amount=opening_balance - account.balance,
                                   note="Opening count", created_by=user)
    account.balance = opening_balance
    account.save(update_fields=["balance", "updated_at"])
    audit.record(restaurant=restaurant, action="shift.open", entity=shift, user=user,
                 summary=f"Shift #{shift.number} opened with {opening_balance}")
    return shift


@transaction.atomic
def cash_movement(shift: CashierShift, *, amount: Decimal, kind: str, note: str, user) -> CashTransaction:
    if shift.status != CashierShift.Status.OPEN:
        raise BusinessRuleError("Shift is closed.", code="shift_closed")
    if kind not in (CashTransaction.Kind.CASH_IN, CashTransaction.Kind.CASH_OUT) or amount <= 0:
        raise BusinessRuleError("Invalid cash movement.", code="invalid_amount")
    signed = amount if kind == CashTransaction.Kind.CASH_IN else -amount
    tx = _cash_move(shift, kind, signed, user, note=note)
    audit.record(restaurant=shift.restaurant, action=f"shift.{kind}", entity=tx, user=user,
                 summary=f"{kind} {amount}: {note}"[:255])
    return tx


def expected_cash(shift: CashierShift) -> Decimal:
    moved = shift.transactions.exclude(kind=CashTransaction.Kind.OPENING).aggregate(s=Sum("amount"))["s"] or ZERO
    return shift.opening_balance + moved


def shift_summary(shift: CashierShift) -> dict:
    by_method = (
        Payment.objects.filter(shift=shift, status=Payment.Status.COMPLETED)
        .values("method__name").annotate(total=Sum("amount"))
    )
    all_payments_in_window = Payment.objects.filter(
        restaurant=shift.restaurant, received_by=shift.opened_by, created_at__gte=shift.opened_at,
        **({"created_at__lte": shift.closed_at} if shift.closed_at else {}),
    ).values("method__name").annotate(total=Sum("amount"))
    tx = {row["kind"]: row["total"] for row in shift.transactions.values("kind").annotate(total=Sum("amount"))}
    return {
        "opening_balance": shift.opening_balance,
        "cash_sales": tx.get(CashTransaction.Kind.SALE, ZERO),
        "cash_refunds": tx.get(CashTransaction.Kind.REFUND, ZERO),
        "cash_in": tx.get(CashTransaction.Kind.CASH_IN, ZERO),
        "cash_out": tx.get(CashTransaction.Kind.CASH_OUT, ZERO),
        "expected_cash": shift.expected_cash if shift.expected_cash is not None else expected_cash(shift),
        "actual_cash": shift.actual_cash,
        "difference": shift.difference,
        "cash_by_method": list(by_method),
        "payments_by_method": list(all_payments_in_window),
    }


@transaction.atomic
def close_shift(shift: CashierShift, *, actual_cash: Decimal, user, note: str = "") -> CashierShift:
    shift = CashierShift.objects.select_for_update().get(pk=shift.pk)
    if shift.status != CashierShift.Status.OPEN:
        raise BusinessRuleError("Shift already closed.", code="shift_closed")
    if actual_cash < 0:
        raise BusinessRuleError("Counted cash cannot be negative.", code="invalid_amount")
    expected = expected_cash(shift)
    shift.expected_cash = expected
    shift.actual_cash = actual_cash
    shift.difference = actual_cash - expected
    shift.status = CashierShift.Status.CLOSED
    shift.closed_at = timezone.now()
    shift.closed_by = user
    shift.note = note[:255]
    shift.save()
    if shift.difference:
        account = CashAccount.objects.select_for_update().get(pk=shift.cash_account_id)
        account.balance += shift.difference
        account.save(update_fields=["balance", "updated_at"])
        CashTransaction.objects.create(restaurant=shift.restaurant, cash_account=account, shift=shift,
                                       kind=CashTransaction.Kind.CLOSING_ADJUSTMENT, amount=shift.difference,
                                       note="Counted cash difference", created_by=user)
    audit.record(restaurant=shift.restaurant, action="shift.close", entity=shift, user=user,
                 summary=f"Shift #{shift.number}: expected {expected}, counted {actual_cash}")
    return shift
