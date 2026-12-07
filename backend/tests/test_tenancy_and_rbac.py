import pytest

from apps.accounts.models import EmployeePermissionOverride, Permission
from apps.core.models import RestaurantModule

pytestmark = pytest.mark.django_db


def test_user_cannot_read_other_restaurant_data(world, other_world):
    other_world.client().post("/api/v1/orders/", {"order_type": "takeaway", "customer": {"name": "X"},
                                                  "items": [{"product_id": other_world.samsa.id, "quantity": 1}]},
                              format="json")
    resp = world.client().get("/api/v1/orders/")
    assert resp.status_code == 200
    assert resp.json()["count"] == 0
    # Selecting a restaurant the user does not belong to is refused.
    resp = world.client().get("/api/v1/orders/", HTTP_X_RESTAURANT="rival")
    assert resp.status_code == 403


def test_cannot_reference_foreign_records_by_id(world, other_world):
    resp = world.client().post("/api/v1/orders/", {
        "order_type": "dine_in", "table": other_world.table.id,
        "items": [{"product_id": world.samsa.id, "quantity": 1}]}, format="json")
    assert resp.status_code == 400
    resp = world.client().post("/api/v1/orders/", {
        "order_type": "takeaway", "customer": {"name": "A"},
        "items": [{"product_id": other_world.samsa.id, "quantity": 1}]}, format="json")
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "product_not_found"


def test_object_detail_is_tenant_scoped(world, other_world):
    resp = other_world.client().get(f"/api/v1/menu/products/{world.samsa.id}/")
    assert resp.status_code == 404


def test_unauthenticated_is_rejected(world):
    from rest_framework.test import APIClient

    assert APIClient().get("/api/v1/orders/").status_code == 401


def test_role_permissions_enforced_on_backend(world):
    waiter = world.client("waiter")
    assert waiter.get("/api/v1/finance/bills/").status_code == 403
    assert waiter.get("/api/v1/staff/employees/").status_code == 403
    assert waiter.get("/api/v1/menu/products/").status_code == 200
    assert waiter.post("/api/v1/menu/products/", {}, format="json").status_code == 403
    chef = world.client("chef")
    assert chef.get("/api/v1/kitchen/board/").status_code == 200
    assert chef.post("/api/v1/orders/", {}, format="json").status_code == 403


def test_disabled_module_blocks_access_but_keeps_data(world):
    client = world.client()
    assert client.get("/api/v1/inventory/ingredients/").status_code == 200
    resp = client.put("/api/v1/settings/modules/", {"inventory": False}, format="json")
    assert resp.status_code == 200
    assert client.get("/api/v1/inventory/ingredients/").status_code == 403
    me = client.get("/api/v1/auth/me/").json()
    assert "inventory" not in me["modules"] and "inventory" not in me["permissions"]
    assert world.lamb.__class__.objects.filter(pk=world.lamb.pk).exists()
    client.put("/api/v1/settings/modules/", {"inventory": True}, format="json")
    assert client.get("/api/v1/inventory/ingredients/").status_code == 200


def test_core_module_cannot_be_disabled(world):
    resp = world.client().put("/api/v1/settings/modules/", {"orders": False}, format="json")
    assert resp.status_code == 409
    assert RestaurantModule.objects.get(restaurant=world.restaurant, module_id="orders").is_enabled


def test_user_overrides(world):
    waiter = world.staff["waiter"]
    perm = Permission.objects.get(module_id="finance", action="read")
    EmployeePermissionOverride.objects.create(employee=waiter, permission=perm, allow=True)
    assert world.client("waiter").get("/api/v1/finance/bills/").status_code == 200
    deny = Permission.objects.get(module_id="menu", action="read")
    EmployeePermissionOverride.objects.create(employee=waiter, permission=deny, allow=False)
    assert world.client("waiter").get("/api/v1/menu/products/").status_code == 403


def test_permission_matrix_update_and_escalation_guard(world):
    cashier_role = world.roles["cashier"]
    resp = world.client().put(f"/api/v1/staff/roles/{cashier_role.id}/permissions/",
                              {"permissions": ["orders.read", "reports.read"]}, format="json")
    assert resp.status_code == 200
    assert set(resp.json()["permissions"]) == {"orders.read", "reports.read"}

    # A manager (staff.read only) cannot edit roles at all.
    resp = world.client("manager").put(f"/api/v1/staff/roles/{cashier_role.id}/permissions/",
                                       {"permissions": ["settings.update"]}, format="json")
    assert resp.status_code == 403

    # Owner role is locked.
    resp = world.client().put(f"/api/v1/staff/roles/{world.roles['owner'].id}/permissions/",
                              {"permissions": []}, format="json")
    assert resp.status_code == 409


def test_non_owner_admin_cannot_grant_unheld_permissions(world):
    from apps.accounts.services import create_employee

    admin = create_employee(world.restaurant, username="adm", password="x-Strong-pass-1", first_name="Adm",
                            roles=[world.roles["manager"]], actor=world.owner)
    staff_update = Permission.objects.get(module_id="staff", action="update")
    EmployeePermissionOverride.objects.create(employee=admin, permission=staff_update, allow=True)
    from rest_framework.test import APIClient

    c = APIClient()
    c.force_authenticate(admin.user)
    resp = c.put(f"/api/v1/staff/roles/{world.roles['waiter'].id}/permissions/",
                 {"permissions": ["settings.update"]}, format="json")
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "privilege_escalation"


def test_last_owner_cannot_be_removed(world):
    resp = world.client().patch(f"/api/v1/staff/employees/{world.owner.id}/",
                                {"role_ids": [world.roles["admin"].id]}, format="json")
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "last_owner"


def test_employee_crud_and_deactivate(world):
    c = world.client()
    resp = c.post("/api/v1/staff/employees/", {"username": "new-waiter", "password": "Very-strong-pass-9",
                                               "first_name": "Aziz", "role_ids": [world.roles["waiter"].id]},
                  format="json")
    assert resp.status_code == 201, resp.json()
    emp_id = resp.json()["id"]
    assert c.post(f"/api/v1/staff/employees/{emp_id}/deactivate/").json()["is_active"] is False
    from rest_framework.test import APIClient

    from apps.accounts.models import Employee

    other = APIClient()
    other.force_authenticate(Employee.objects.get(pk=emp_id).user)
    assert other.get("/api/v1/orders/").status_code == 403


def test_login_and_me(world):
    from rest_framework.test import APIClient

    c = APIClient()
    resp = c.post("/api/v1/auth/login/", {"username": "caravan-owner", "password": "x-Strong-pass-1"},
                  format="json")
    assert resp.status_code == 200
    body = resp.json()
    assert body["session"]["employee"]["is_owner"] is True
    assert "settings" in body["session"]["permissions"]
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {body['access']}")
    assert c.get("/api/v1/auth/me/").status_code == 200
    bad = APIClient().post("/api/v1/auth/login/", {"username": "caravan-owner", "password": "nope"}, format="json")
    assert bad.status_code == 401


def test_run_scheduled_tasks_command(world):
    from io import StringIO

    from django.core.management import call_command

    out = StringIO()
    call_command("run_scheduled_tasks", stdout=out)
    assert "low-stock-scan:" in out.getvalue() and "expire-idle-table-sessions:" in out.getvalue()


def test_create_restaurant_command(db, monkeypatch):
    from django.core.management import call_command
    from django.core.management.base import CommandError

    from apps.accounts.models import Employee
    from apps.core.models import Restaurant

    with pytest.raises(CommandError):
        call_command("create_restaurant", name="Lagman House", owner_username="boss")
    monkeypatch.setenv("OWNER_PASSWORD", "Str0ng-owner-pass!")
    call_command("create_restaurant", name="Lagman House", owner_username="boss")
    restaurant = Restaurant.objects.get(slug="lagman-house")
    owner = Employee.objects.get(restaurant=restaurant, user__username="boss")
    assert owner.roles.filter(is_owner=True).exists()
    assert owner.user.check_password("Str0ng-owner-pass!")
