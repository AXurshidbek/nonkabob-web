from decimal import Decimal

import pytest

from apps.core.exceptions import BusinessRuleError
from apps.inventory.models import Stock
from apps.orders import services
from apps.orders.models import Order
from apps.orders.pricing import ItemInput

pytestmark = pytest.mark.django_db
D = Decimal


def _dine_in(world, client="cashier", table=None, items=None):
    return world.client(client).post("/api/v1/orders/", {
        "order_type": "dine_in", "table": (table or world.table).id,
        "items": items or [{"product_id": world.shashlik.id, "quantity": 3},
                           {"product_id": world.samsa.id, "quantity": 2}],
    }, format="json")


def test_create_order_prices_on_server_and_matches_design(world):
    resp = _dine_in(world)
    assert resp.status_code == 201, resp.json()
    body = resp.json()
    # 3 × 68,000 + 2 × 22,000 = 248,000; +10% service = 272,800 (design reference)
    assert D(body["subtotal"]) == D("248000")
    assert D(body["service_charge_amount"]) == D("24800")
    assert D(body["total"]) == D("272800")
    assert body["status"] == "new"
    world.table.refresh_from_db()
    assert world.table.status == "occupied"


def test_client_prices_are_ignored(world):
    resp = world.client("cashier").post("/api/v1/orders/", {
        "order_type": "takeaway", "customer": {"name": "Sardor"},
        "items": [{"product_id": world.samsa.id, "quantity": 1, "price": "1"}], "total": "1"}, format="json")
    assert D(resp.json()["total"]) == D("22000")  # no service charge on takeaway


def test_variants_and_addons_validated(world):
    order = services.create_order(world.restaurant, order_type="takeaway", customer=services.CustomerInput("A"),
                                  items=[ItemInput(world.shashlik.id, 2, world.variant.id, [world.addon.id])])
    item = order.items.get()
    assert item.unit_price == D("70000") and item.addons_total == D("6000") and item.line_total == D("152000")
    with pytest.raises(BusinessRuleError):
        services.create_order(world.restaurant, order_type="takeaway",
                              items=[ItemInput(world.samsa.id, 1, None, [world.addon.id])])


def test_unavailable_product_rejected(world):
    world.samsa.is_available = False
    world.samsa.save()
    with pytest.raises(BusinessRuleError) as exc:
        services.create_order(world.restaurant, order_type="takeaway",
                              items=[ItemInput(world.samsa.id, 1)])
    assert exc.value.error_code == "product_unavailable"


def test_multiple_orders_share_table_session_and_bill(world):
    first = _dine_in(world).json()
    second = _dine_in(world, client="waiter", items=[{"product_id": world.lemonade.id, "quantity": 2}]).json()
    assert first["table_session"] == second["table_session"]
    assert first["bill"] == second["bill"]
    session = world.client("cashier").get(f"/api/v1/pos/sessions/{first['table_session']}/").json()
    assert len(session["orders"]) == 2
    assert D(session["bill"]["total"]) == D("272800") + D("61600")


def test_add_items_to_existing_order(world):
    order_id = _dine_in(world).json()["id"]
    resp = world.client("cashier").post(f"/api/v1/orders/{order_id}/add-items/",
                                        {"items": [{"product_id": world.lemonade.id, "quantity": 1}]}, format="json")
    assert resp.status_code == 200
    assert D(resp.json()["subtotal"]) == D("276000")
    stations = {t["station"] for t in resp.json()["tickets"]}
    assert stations == {"grill", "main", "bar"}


def test_hold_and_resume(world):
    resp = world.client("cashier").post("/api/v1/orders/", {
        "order_type": "takeaway", "customer": {"name": "A"}, "hold": True,
        "items": [{"product_id": world.samsa.id, "quantity": 1}]}, format="json")
    order = resp.json()
    assert order["status"] == "draft" and order["bill"] is None
    board = world.client("chef").get("/api/v1/kitchen/board/").json()["orders"]
    assert all(o["id"] != order["id"] for o in board)
    resumed = world.client("cashier").post(f"/api/v1/orders/{order['id']}/send/").json()
    assert resumed["status"] == "new" and resumed["bill"] is not None


def test_kitchen_flow_with_stations_and_stock(world):
    order_id = _dine_in(world).json()["id"]
    chef = world.client("chef")
    stock = Stock.objects.get(ingredient=world.lamb)
    assert stock.quantity == D("10")

    assert chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "confirmed"},
                     format="json").json()["status"] == "confirmed"
    stock.refresh_from_db()
    assert stock.quantity == D("9.25")  # 3 × 0.25 kg consumed once on acceptance

    resp = chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "preparing", "station": "grill"},
                     format="json")
    assert resp.json()["status"] == "preparing"
    chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "preparing", "station": "main"},
              format="json")
    chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "ready", "station": "grill"}, format="json")
    assert Order.objects.get(pk=order_id).status == "preparing"  # main station not ready yet
    chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "ready", "station": "main"}, format="json")
    assert Order.objects.get(pk=order_id).status == "ready"
    grill_board = chef.get("/api/v1/kitchen/board/?station=bar").json()["orders"]
    assert grill_board == []
    chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "completed"}, format="json")
    assert Order.objects.get(pk=order_id).status == "completed"
    stock.refresh_from_db()
    assert stock.quantity == D("9.25")


def test_cannot_skip_backwards(world):
    order_id = _dine_in(world).json()["id"]
    chef = world.client("chef")
    chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "confirmed"}, format="json")
    resp = chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "completed", "station": "grill"},
                     format="json")
    assert resp.status_code == 200
    resp = chef.post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "ready", "station": "main"},
                     format="json")
    assert resp.status_code == 409


def test_insufficient_stock_blocks_acceptance(world):
    order = services.create_order(world.restaurant, order_type="takeaway", customer=services.CustomerInput("A"),
                                  items=[ItemInput(world.shashlik.id, 50)])
    with pytest.raises(BusinessRuleError) as exc:
        services.advance_kitchen(order, "confirmed")
    assert exc.value.error_code == "insufficient_stock"
    assert Stock.objects.get(ingredient=world.lamb).quantity == D("10")


def test_cancel_requires_permission_and_reverses_stock(world):
    order_id = _dine_in(world).json()["id"]
    world.client("chef").post(f"/api/v1/kitchen/orders/{order_id}/advance/", {"status": "confirmed"},
                              format="json")
    assert world.client("waiter").post(f"/api/v1/orders/{order_id}/cancel/", {"reason": "x"},
                                       format="json").status_code == 403
    resp = world.client("manager").post(f"/api/v1/orders/{order_id}/cancel/", {"reason": "Guest left"},
                                        format="json")
    assert resp.status_code == 200 and resp.json()["status"] == "cancelled"
    assert Stock.objects.get(ingredient=world.lamb).quantity == D("10")
    bill_total = world.client("cashier").get(f"/api/v1/finance/bills/{resp.json()['bill']}/").json()["total"]
    assert D(bill_total) == 0


def test_order_idempotency(world):
    payload = {"order_type": "takeaway", "customer": {"name": "A"},
               "items": [{"product_id": world.samsa.id, "quantity": 1}]}
    c = world.client("cashier")
    a = c.post("/api/v1/orders/", payload, format="json", HTTP_IDEMPOTENCY_KEY="abc").json()
    b = c.post("/api/v1/orders/", payload, format="json", HTTP_IDEMPOTENCY_KEY="abc").json()
    assert a["id"] == b["id"]
    assert Order.objects.count() == 1


def test_delivery_order_and_courier_flow(world):
    resp = world.client("cashier").post("/api/v1/orders/", {
        "order_type": "delivery", "customer": {"name": "Timur", "phone": "+998901112233"},
        "delivery": {"address": "Chilonzor 9", "courier_id": world.staff["delivery_staff"].id},
        "items": [{"product_id": world.samsa.id, "quantity": 2}]}, format="json")
    assert resp.status_code == 201, resp.json()
    body = resp.json()
    assert D(body["delivery_fee"]) == world.restaurant.settings.default_delivery_fee
    courier = world.client("delivery_staff")
    deliveries = courier.get("/api/v1/deliveries/").json()["results"]
    assert len(deliveries) == 1
    did = deliveries[0]["id"]
    active = courier.get("/api/v1/deliveries/", {"status__in": "pending,assigned,picked_up"}).json()["results"]
    assert [d["id"] for d in active] == [did]
    assert courier.get("/api/v1/deliveries/", {"status__in": "delivered,failed"}).json()["results"] == []
    assert courier.post(f"/api/v1/deliveries/{did}/status/", {"status": "picked_up"},
                        format="json").status_code == 200
    assert courier.post(f"/api/v1/deliveries/{did}/status/", {"status": "delivered"},
                        format="json").json()["status"] == "delivered"
    assert Order.objects.get(pk=body["id"]).status == "completed"


def test_table_transfer_and_merge(world):
    from apps.tables.models import Table

    t3 = Table.objects.create(restaurant=world.restaurant, area=world.table.area, number="06")
    _dine_in(world)
    c = world.client("manager")
    resp = c.post(f"/api/v1/tables/tables/{world.table.id}/transfer/", {"table": t3.id}, format="json")
    assert resp.status_code == 200 and resp.json()["status"] == "occupied"
    world.table.refresh_from_db()
    assert world.table.status == "cleaning"

    _dine_in(world, table=world.table2, items=[{"product_id": world.lemonade.id, "quantity": 1}])
    resp = c.post(f"/api/v1/tables/tables/{world.table2.id}/merge/", {"table": t3.id}, format="json")
    assert resp.status_code == 200
    session = resp.json()["active_session"]
    assert session["order_count"] == 2
    assert D(session["total"]) == D("272800") + D("30800")
