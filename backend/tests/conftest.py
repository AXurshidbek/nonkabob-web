from decimal import Decimal

import pytest
from rest_framework.test import APIClient

D = Decimal


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


class World:
    """A provisioned restaurant with menu, table, staff and stock."""

    def __init__(self, slug: str):
        from apps.accounts.models import Role, User
        from apps.accounts.services import create_employee
        from apps.catalog.models import Addon, Category, Product, ProductVariant
        from apps.core.onboarding import provision_restaurant
        from apps.inventory.models import Ingredient, RecipeItem
        from apps.inventory.services import _apply
        from apps.tables.models import DiningArea, QRCode, Table

        self.owner_user = User.objects.create_user(username=f"{slug}-owner", password="x-Strong-pass-1")
        self.restaurant = provision_restaurant(tenant_name=slug, restaurant_name=slug.title(), slug=slug,
                                               owner_user=self.owner_user)
        r = self.restaurant
        self.owner = self.owner_user.employments.get(restaurant=r)
        roles = {x.code: x for x in Role.objects.filter(restaurant=r)}
        self.roles = roles
        self.staff = {}
        for code in ("cashier", "waiter", "chef", "manager", "delivery_staff"):
            self.staff[code] = create_employee(r, username=f"{slug}-{code}", password="x-Strong-pass-1",
                                               first_name=code.title(), roles=[roles[code]], actor=self.owner)

        cat = Category.objects.create(restaurant=r, name="Grill")
        self.shashlik = Product.objects.create(restaurant=r, category=cat, name="Lamb Shashlik", price=D("68000"),
                                               station="grill")
        self.samsa = Product.objects.create(restaurant=r, category=cat, name="Tandoor Samsa", price=D("22000"))
        self.lemonade = Product.objects.create(restaurant=r, category=cat, name="Mint Lemonade", price=D("28000"),
                                               station="bar")
        self.variant = ProductVariant.objects.create(product=self.shashlik, name="Well done", price_delta=D("2000"))
        self.addon = Addon.objects.create(restaurant=r, name="Bread", price=D("6000"))
        self.shashlik.addons.add(self.addon)

        area = DiningArea.objects.create(restaurant=r, name="Hall")
        self.table = Table.objects.create(restaurant=r, area=area, number="04")
        self.table2 = Table.objects.create(restaurant=r, area=area, number="05")
        self.qr = QRCode.objects.create(restaurant=r, table=self.table)
        QRCode.objects.create(restaurant=r, table=self.table2)

        self.lamb = Ingredient.objects.create(restaurant=r, name="Lamb", unit="kg", low_stock_threshold=D("1"))
        _apply(r, r.settings.default_warehouse, self.lamb, D("10"), "adjustment", note="init")
        RecipeItem.objects.create(product=self.shashlik, ingredient=self.lamb, quantity=D("0.25"))

        from apps.finance.models import CashAccount, PaymentMethod

        self.cash = PaymentMethod.objects.get(restaurant=r, code="cash")
        self.card = PaymentMethod.objects.get(restaurant=r, code="card")
        self.drawer = CashAccount.objects.get(restaurant=r)

    def client(self, who: str = "owner") -> APIClient:
        c = APIClient()
        user = self.owner_user if who == "owner" else self.staff[who].user
        c.force_authenticate(user)
        return c


@pytest.fixture
def world(db):
    return World("caravan")


@pytest.fixture
def other_world(db):
    return World("rival")


@pytest.fixture(autouse=True)
def _fast_hashing(settings):
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]


@pytest.fixture(autouse=True)
def _clear_throttle_cache():
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()
