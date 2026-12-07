from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.tables.models import TableSession

pytestmark = pytest.mark.django_db
D = Decimal


def guest(world, existing: str | None = None):
    c = APIClient()
    headers = {"HTTP_X_GUEST_TOKEN": existing} if existing else {}
    resp = c.post(f"/api/v1/public/qr/{world.qr.token}/join/", **headers)
    assert resp.status_code in (200, 201), resp.json()
    token = resp.json()["guest_token"]
    c.credentials(HTTP_X_GUEST_TOKEN=token)
    return c, token


def test_qr_info_and_invalid_token(world):
    c = APIClient()
    info = c.get(f"/api/v1/public/qr/{world.qr.token}/").json()
    assert info["table"]["number"] == "04" and info["name"] == "Caravan"
    assert c.get("/api/v1/public/qr/not-a-real-token/").status_code == 403
    # Sequential IDs are never accepted as tokens.
    assert c.get(f"/api/v1/public/qr/{world.table.id}/").status_code == 403


def test_qr_multi_guest_session_flow(world):
    g1, _ = guest(world)
    g2, _ = guest(world)
    r1 = g1.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
                 {"items": [{"product_id": world.shashlik.id, "quantity": 1}]}, format="json",
                 HTTP_IDEMPOTENCY_KEY="k1")
    assert r1.status_code == 201, r1.json()
    assert r1.json()["status"] == "pending_approval"  # default requires staff approval
    dup = g1.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
                  {"items": [{"product_id": world.shashlik.id, "quantity": 1}]}, format="json",
                  HTTP_IDEMPOTENCY_KEY="k1")
    assert dup.json()["number"] == r1.json()["number"]
    g2.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
            {"items": [{"product_id": world.lemonade.id, "quantity": 2}]}, format="json")

    orders = g1.get(f"/api/v1/public/qr/{world.qr.token}/orders/").json()
    assert [o["mine"] for o in orders] == [True, False]
    assert TableSession.objects.filter(table=world.table, status="open").count() == 1

    # Staff approval sends the order to the kitchen.
    from apps.orders.models import Order

    pending = Order.objects.filter(source="qr", status="pending_approval")
    assert pending.count() == 2
    for o in pending:
        assert world.client("waiter").post(f"/api/v1/orders/{o.id}/approve/").json()["status"] == "new"

    bill = g2.get(f"/api/v1/public/qr/{world.qr.token}/bill/").json()
    assert D(str(bill["subtotal"])) == D("124000")
    assert D(str(bill["total"])) == D("136400")
    assert D(str(bill["my_total"])) == D("61600")
    assert D(str(bill["balance_due"])) == D("136400")


def test_qr_auto_accept_setting(world):
    s = world.restaurant.settings
    s.qr_auto_accept = True
    s.save()
    g, _ = guest(world)
    resp = g.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
                  {"items": [{"product_id": world.samsa.id, "quantity": 1}]}, format="json")
    assert resp.json()["status"] == "new"


def test_qr_requires_guest_token_and_closed_sessions_are_sealed(world):
    anon = APIClient()
    assert anon.get(f"/api/v1/public/qr/{world.qr.token}/bill/").status_code == 403
    g, token = guest(world)
    g.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
           {"items": [{"product_id": world.samsa.id, "quantity": 1}]}, format="json")
    session = TableSession.objects.get(table=world.table, status="open")
    from apps.tables.services import close_session

    close_session(session, force=True)
    # Previous guest can no longer read the bill.
    assert g.get(f"/api/v1/public/qr/{world.qr.token}/bill/").status_code == 403
    # Re-joining yields a fresh session that does not show previous orders.
    g2, token2 = guest(world, existing=token)
    assert token2 != token
    assert g2.get(f"/api/v1/public/qr/{world.qr.token}/orders/").json() == []


def test_revoked_qr_is_rejected(world):
    g, _ = guest(world)
    resp = world.client("manager").post(f"/api/v1/tables/tables/{world.table.id}/regenerate-qr/")
    assert resp.status_code == 200
    new_token = resp.json()["qr"]["token"]
    assert new_token != world.qr.token
    assert g.get(f"/api/v1/public/qr/{world.qr.token}/menu/").status_code == 403
    assert APIClient().get(f"/api/v1/public/qr/{new_token}/menu/").status_code == 200


def test_qr_menu_hides_non_qr_products(world):
    world.lemonade.show_on_qr = False
    world.lemonade.save()
    menu = APIClient().get(f"/api/v1/public/qr/{world.qr.token}/menu/?lang=en").json()
    names = {p["name"] for p in menu["products"]}
    assert "Mint Lemonade" not in names and "Lamb Shashlik" in names


# --- finance ----------------------------------------------------------------
def _bill_for_table(world):
    order = world.client("cashier").post("/api/v1/orders/", {
        "order_type": "dine_in", "table": world.table.id,
        "items": [{"product_id": world.shashlik.id, "quantity": 3}, {"product_id": world.samsa.id, "quantity": 2}],
    }, format="json").json()
    return order["bill"]


def _open_shift(world, opening="100000"):
    return world.client("cashier").post("/api/v1/pos/shifts/open/", {
        "cash_account": world.drawer.id, "opening_balance": opening}, format="json")


def test_cash_requires_open_shift(world):
    bill = _bill_for_table(world)
    resp = world.client("cashier").post(f"/api/v1/finance/bills/{bill}/pay/", {
        "method": world.cash.id, "amount": "1000"}, format="json", HTTP_IDEMPOTENCY_KEY="p1")
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "shift_required"


def test_payment_requires_idempotency_key(world):
    bill = _bill_for_table(world)
    resp = world.client("cashier").post(f"/api/v1/finance/bills/{bill}/pay/", {
        "method": world.card.id, "amount": "1000"}, format="json")
    assert resp.status_code == 409


def test_partial_split_and_mixed_payments_close_table(world):
    _open_shift(world)
    bill = _bill_for_table(world)
    c = world.client("cashier")
    shares = c.post(f"/api/v1/finance/bills/{bill}/split-equal/", {"parts": 3}, format="json").json()["shares"]
    assert sum(D(s) for s in shares) == D("272800")

    r1 = c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.card.id, "amount": shares[0],
                                                       "payer_label": "Guest 1"}, format="json",
                HTTP_IDEMPOTENCY_KEY="p1")
    assert r1.status_code == 201 and r1.json()["status"] == "partially_paid"
    # Replaying the same idempotency key does not double-charge.
    replay = c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.card.id, "amount": shares[0]},
                    format="json", HTTP_IDEMPOTENCY_KEY="p1")
    assert D(replay.json()["paid_amount"]) == D(shares[0])

    over = c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.card.id, "amount": "999999"},
                  format="json", HTTP_IDEMPOTENCY_KEY="p-over")
    assert over.status_code == 409 and over.json()["error"]["code"] == "overpayment"

    c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.cash.id, "amount": shares[1],
                                                  "tendered": "100000"}, format="json", HTTP_IDEMPOTENCY_KEY="p2")
    last = c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.card.id, "amount": shares[2]},
                  format="json", HTTP_IDEMPOTENCY_KEY="p3").json()
    assert last["status"] == "paid" and D(last["balance_due"]) == 0
    assert len(last["payments"]) == 3
    world.table.refresh_from_db()
    assert world.table.status == "cleaning"
    assert not TableSession.objects.filter(table=world.table, status="open").exists()
    cash_payment = next(p for p in last["payments"] if p["method_kind"] == "cash")
    assert D(cash_payment["change_given"]) == D("100000") - D(shares[1])


def test_split_by_items(world):
    bill = _bill_for_table(world)
    from apps.orders.models import OrderItem

    items = list(OrderItem.objects.filter(order__bill_id=bill).order_by("id"))
    groups = world.client("cashier").post(f"/api/v1/finance/bills/{bill}/split-items/",
                                          {"groups": [[items[0].id], [items[1].id]]}, format="json").json()["groups"]
    assert D(groups[0]["amount"]) == D("224400")  # 204,000 + 10%
    assert D(groups[1]["amount"]) == D("48400")


def test_refund_rules_and_shift_close(world):
    shift = _open_shift(world, "100000").json()
    bill = _bill_for_table(world)
    c = world.client("cashier")
    paid = c.post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.cash.id, "amount": "272800"},
                  format="json", HTTP_IDEMPOTENCY_KEY="full").json()
    payment_id = paid["payments"][0]["id"]
    # Cashiers cannot refund (finance.delete); managers can.
    assert c.post(f"/api/v1/finance/payments/{payment_id}/refund/", {"amount": "1000", "reason": "x"},
                  format="json", HTTP_IDEMPOTENCY_KEY="r0").status_code == 403
    m = world.client("manager")
    too_much = m.post(f"/api/v1/finance/payments/{payment_id}/refund/", {"amount": "300000", "reason": "x"},
                      format="json", HTTP_IDEMPOTENCY_KEY="r1")
    assert too_much.status_code == 409
    ok = m.post(f"/api/v1/finance/payments/{payment_id}/refund/", {"amount": "22000", "reason": "Cold samsa"},
                format="json", HTTP_IDEMPOTENCY_KEY="r2")
    assert ok.status_code == 201

    c.post(f"/api/v1/pos/shifts/{shift['id']}/cash/", {"kind": "cash_out", "amount": "50000",
                                                       "note": "Bread supplier"}, format="json")
    closed = c.post(f"/api/v1/pos/shifts/{shift['id']}/close/", {"actual_cash": "300000"}, format="json").json()
    expected = D("100000") + D("272800") - D("22000") - D("50000")
    assert D(closed["expected_cash"]) == expected
    assert D(closed["difference"]) == D("300000") - expected


def test_invoice_and_receipt(world):
    bill = _bill_for_table(world)
    c = world.client("cashier")
    inv = c.post(f"/api/v1/finance/bills/{bill}/invoice/", {"customer_name": "LLC Silk"}, format="json")
    assert inv.status_code == 201 and inv.json()["number"].startswith("INV-")
    receipt = c.get(f"/api/v1/finance/bills/{bill}/receipt/").json()
    assert receipt["total"] == "272800.00" and len(receipt["lines"]) == 2


def test_purchase_receive_updates_stock(world):
    from apps.inventory.models import Stock, Supplier

    sup = Supplier.objects.create(restaurant=world.restaurant, name="Halal Meat Co.")
    c = world.client("manager")
    po = c.post("/api/v1/inventory/purchases/", {
        "supplier": sup.id, "warehouse": world.restaurant.settings.default_warehouse_id,
        "items": [{"ingredient": world.lamb.id, "quantity": "5", "unit_cost": "140000",
                   "expiry_date": "2027-01-01"}]}, format="json")
    assert po.status_code == 201, po.json()
    assert D(po.json()["total"]) == D("700000")
    assert c.post(f"/api/v1/inventory/purchases/{po.json()['id']}/receive/").json()["status"] == "received"
    assert Stock.objects.get(ingredient=world.lamb).quantity == D("15")


def test_dashboard_and_reports(world):
    _open_shift(world)
    bill = _bill_for_table(world)
    world.client("cashier").post(f"/api/v1/finance/bills/{bill}/pay/", {"method": world.card.id,
                                                                        "amount": "272800"}, format="json",
                                 HTTP_IDEMPOTENCY_KEY="d1")
    dash = world.client().get("/api/v1/reports/dashboard/").json()
    assert D(str(dash["revenue"])) == D("272800") and dash["orders"] == 1
    assert world.client("waiter").get("/api/v1/reports/sales/").status_code == 403
    sales = world.client().get("/api/v1/reports/sales/").json()
    assert D(str(sales["data"]["totals"]["revenue"])) == D("272800")
    pays = world.client().get("/api/v1/reports/payments/").json()["data"]
    assert D(str(pays["total_collected"])) == D("272800")


def test_website_order_flow(world):
    c = APIClient()
    info = c.get("/api/v1/public/r/caravan/").json()
    assert info["name"] == "Caravan"
    resp = c.post("/api/v1/public/r/caravan/orders/", {
        "order_type": "delivery", "customer": {"name": "Lola", "phone": "+998901234567"},
        "delivery": {"address": "Yunusobod 4", "fee": "1"},
        "items": [{"product_id": world.samsa.id, "quantity": 2}]}, format="json")
    assert resp.status_code == 201, resp.json()
    body = resp.json()
    assert body["status"] == "pending_approval"
    assert D(str(body["delivery_fee"])) == world.restaurant.settings.default_delivery_fee  # client fee ignored
    track = c.get(f"/api/v1/public/r/caravan/orders/{body['public_id']}/").json()
    assert track["number"] == body["number"]


def test_qr_order_rate_limited(world, settings):
    from django.core.cache import cache

    from apps.storefront.throttles import QROrderThrottle

    cache.clear()
    QROrderThrottle.THROTTLE_RATES = {**QROrderThrottle.THROTTLE_RATES, "qr_order": "3/min"}
    try:
        g, _ = guest(world)
        codes = [g.post(f"/api/v1/public/qr/{world.qr.token}/orders/",
                        {"items": [{"product_id": world.samsa.id, "quantity": 1}]}, format="json").status_code
                 for _ in range(4)]
    finally:
        QROrderThrottle.THROTTLE_RATES = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    assert 429 in codes
