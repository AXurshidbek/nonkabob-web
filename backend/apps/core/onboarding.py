"""Tenant provisioning. Used by the seed command now and by the future Super Admin."""
from django.db import transaction
from django.utils.text import slugify

from .models import Branch, Module, Restaurant, RestaurantModule, RestaurantSettings, Subscription, Tenant


@transaction.atomic
def provision_restaurant(*, tenant_name: str, restaurant_name: str, owner_user, slug: str | None = None,
                         plan=None, branch_name: str = "Main", currency: str = "UZS") -> Restaurant:
    from apps.accounts.models import Employee, EmployeeRole
    from apps.accounts.services import create_default_roles, ensure_permission_catalog
    from apps.finance.models import CashAccount, PaymentMethod
    from apps.inventory.models import Warehouse

    ensure_permission_catalog()
    slug = slug or slugify(restaurant_name)
    tenant = Tenant.objects.create(name=tenant_name, slug=slug)
    restaurant = Restaurant.objects.create(tenant=tenant, name=restaurant_name, slug=slug)
    branch = Branch.objects.create(restaurant=restaurant, name=branch_name, code="main", is_main=True)
    warehouse = Warehouse.objects.create(restaurant=restaurant, branch=branch, name="Main Kitchen")
    RestaurantSettings.objects.create(restaurant=restaurant, currency=currency,
                                      enabled_languages=["uz", "ru", "en"], default_warehouse=warehouse)

    allowed = set(plan.module_codes) if plan else None
    for module in Module.objects.all():
        RestaurantModule.objects.create(
            restaurant=restaurant, module=module,
            is_enabled=module.is_core or allowed is None or module.code in allowed,
        )
    if plan:
        Subscription.objects.create(tenant=tenant, plan=plan)

    roles = create_default_roles(restaurant)
    owner = Employee.objects.create(restaurant=restaurant, user=owner_user, branch=branch, position="Owner")
    EmployeeRole.objects.create(employee=owner, role=roles["owner"])

    PaymentMethod.objects.bulk_create([
        PaymentMethod(restaurant=restaurant, code="cash", name="Cash", kind="cash", sort_order=1,
                      name_translations={"uz": "Naqd", "ru": "Наличные", "en": "Cash"}),
        PaymentMethod(restaurant=restaurant, code="card", name="Card", kind="card", sort_order=2,
                      name_translations={"uz": "Karta", "ru": "Карта", "en": "Card"}),
        PaymentMethod(restaurant=restaurant, code="payme", name="Payme", kind="other", sort_order=3),
        PaymentMethod(restaurant=restaurant, code="click", name="Click", kind="other", sort_order=4),
    ])
    CashAccount.objects.create(restaurant=restaurant, branch=branch, name="Drawer POS #1")
    return restaurant
