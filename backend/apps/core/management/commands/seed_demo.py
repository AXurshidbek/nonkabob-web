"""Development seed: the "Caravan Kitchen" demo restaurant from the design references.

Creates realistic catalog, tables, staff, inventory and (optionally) a day of orders
through the real service layer. Intended for local development and demos only.
"""
import secrets
from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

D = Decimal

CATEGORIES = [
    ("plov", "Plov & Mains", {"uz": "Osh va asosiy taomlar", "ru": "Плов и основные блюда"}, "soup", "main"),
    ("grill", "Charcoal Grill", {"uz": "Ko'mir grili", "ru": "Мангал"}, "flame", "grill"),
    ("tandoor", "Tandoor & Manti", {"uz": "Tandir va manti", "ru": "Тандыр и манты"}, "cooking-pot", "main"),
    ("salads", "Salads", {"uz": "Salatlar", "ru": "Салаты"}, "salad", "main"),
    ("drinks", "Drinks", {"uz": "Ichimliklar", "ru": "Напитки"}, "cup-soda", "bar"),
    ("desserts", "Desserts", {"uz": "Shirinliklar", "ru": "Десерты"}, "cake-slice", "dessert"),
]

# key, category, name, price, station, featured, translations(uz, ru), description(en)
PRODUCTS = [
    ("plov", "plov", "Samarkand Plov", 75000, "main", True,
     ("Samarqand oshi", "Самаркандский плов"),
     "Saffron devzira rice, tender beef, yellow carrots & chickpeas."),
    ("shashlik", "grill", "Lamb Shashlik", 68000, "grill", True,
     ("Qo'y go'shti shashlik", "Шашлык из баранины"),
     "Charcoal-grilled skewers with sumac onion & warm bread."),
    ("manti", "tandoor", "Steamed Manti", 56000, "main", True,
     ("Bug'da pishgan manti", "Манты на пару"),
     "5 hand-folded dumplings with spiced beef & herb yogurt."),
    ("lagman", "plov", "Hand-Pulled Lagman", 62000, "main", False,
     ("Cho'zma lag'mon", "Лагман"),
     "Hand-pulled noodles in a rich beef and vegetable broth."),
    ("samsa", "tandoor", "Tandoor Samsa", 22000, "main", False,
     ("Tandir somsa", "Самса из тандыра"),
     "Flaky pastry baked on the tandoor wall."),
    ("achichuk", "salads", "Achichuk Salad", 24000, "main", True,
     ("Achchiq-chuchuk", "Салат Аччик-чучук"),
     "Heirloom tomatoes, sweet red onion, and fresh basil."),
    ("lemonade", "drinks", "Mint Lemonade", 28000, "bar", False,
     ("Yalpizli limonad", "Мятный лимонад"),
     "House lemonade with fresh mint and lime."),
    ("baklava", "desserts", "Pistachio Baklava", 38000, "dessert", False,
     ("Pistali paxlava", "Пахлава с фисташками"),
     "Layers of filo, honey syrup and roasted pistachio."),
    ("chuchvara", "tandoor", "Chuchvara Soup", 45000, "main", False,
     ("Chuchvara", "Чучвара"), "Tiny dumplings in a clear lamb broth."),
    ("kebab", "grill", "Lula Kebab", 58000, "grill", False,
     ("Lula kabob", "Люля-кебаб"), "Minced lamb kebab with herbs and grilled tomato."),
    ("green_tea", "drinks", "Green Tea Pot", 12000, "bar", False,
     ("Ko'k choy", "Зелёный чай"), "A pot of Uzbek green tea."),
    ("halva", "desserts", "Sesame Halva", 26000, "dessert", False,
     ("Kunjutli holva", "Кунжутная халва"), "Traditional sesame halva with walnuts."),
]

INGREDIENTS = [
    # name, unit, cost, threshold, initial
    ("Lamb Shoulder (Halal)", "kg", 145000, 12, D("4.2")),
    ("Beef (Halal)", "kg", 120000, 10, D("28")),
    ("Devzira Plov Rice", "kg", 32000, 25, D("11.6")),
    ("Yellow Carrots", "kg", 8000, 10, D("40")),
    ("Red Onion", "kg", 6000, 8, D("35")),
    ("Flour", "kg", 7000, 15, D("60")),
    ("Tomatoes", "kg", 14000, 8, D("22")),
    ("Fresh Mint & Lime", "kg", 40000, 5, D("1.3")),
    ("Pistachio", "kg", 260000, 2, D("4.5")),
    ("Cotton Seed Oil", "l", 22000, 10, D("30")),
]

RECIPES = {
    "plov": [("Devzira Plov Rice", "0.15"), ("Beef (Halal)", "0.12"), ("Yellow Carrots", "0.12"),
             ("Cotton Seed Oil", "0.04")],
    "shashlik": [("Lamb Shoulder (Halal)", "0.25"), ("Red Onion", "0.05")],
    "manti": [("Beef (Halal)", "0.15"), ("Flour", "0.1"), ("Red Onion", "0.05")],
    "lagman": [("Beef (Halal)", "0.1"), ("Flour", "0.15"), ("Tomatoes", "0.05")],
    "samsa": [("Beef (Halal)", "0.08"), ("Flour", "0.08"), ("Red Onion", "0.03")],
    "achichuk": [("Tomatoes", "0.2"), ("Red Onion", "0.06")],
    "lemonade": [("Fresh Mint & Lime", "0.04")],
    "baklava": [("Pistachio", "0.03"), ("Flour", "0.04")],
    "kebab": [("Lamb Shoulder (Halal)", "0.2"), ("Red Onion", "0.04")],
}

STAFF = [
    # username, first, last, role, position
    ("manager", "Malika", "Yusupova", "manager", "Floor Manager"),
    ("cashier", "Sardor", "Karimov", "cashier", "Cashier"),
    ("waiter", "Aziz", "Rakhimov", "waiter", "Waiter"),
    ("chef", "Bobur", "Tashkentov", "chef", "Head Chef"),
    ("kitchen", "Nodira", "Saidova", "kitchen_manager", "Kitchen Manager"),
    ("courier", "Timur", "Rustamov", "delivery_staff", "Courier"),
    ("accountant", "Gulnora", "Azimova", "accountant", "Accountant"),
]


class Command(BaseCommand):
    help = "Seed the Caravan Kitchen demo restaurant (development only)."

    def add_arguments(self, parser):
        parser.add_argument("--password", help="Password for all demo users (random if omitted).")
        parser.add_argument("--with-orders", action="store_true", help="Also create a day of demo orders.")

    @transaction.atomic
    def handle(self, *args, **opts):
        from apps.accounts.models import Role, User
        from apps.accounts.services import create_employee
        from apps.catalog.models import (
            Addon,
            Category,
            CategoryTranslation,
            Product,
            ProductTranslation,
            ProductVariant,
        )
        from apps.core.access import is_owner
        from apps.core.models import Restaurant
        from apps.core.onboarding import provision_restaurant
        from apps.inventory.models import Ingredient, RecipeItem, Supplier
        from apps.inventory.services import _apply
        from apps.tables.models import DiningArea, QRCode, Table

        if Restaurant.objects.filter(slug="caravan-kitchen").exists():
            raise CommandError("Demo restaurant already exists. Use a fresh database to reseed.")

        password = opts.get("password") or secrets.token_urlsafe(10)
        owner = User.objects.create_user(username="owner", password=password, first_name="Dilshod",
                                         last_name="Alimov", email="owner@caravan.example")
        r = provision_restaurant(tenant_name="Caravan Group", restaurant_name="Caravan Kitchen",
                                 slug="caravan-kitchen", owner_user=owner, branch_name="Tashkent Center (Flagship)")
        r.tagline = {"en": "Silk Road flavours, cooked over fire.",
                     "uz": "Ipak yo'li ta'mlari, olovda pishirilgan.",
                     "ru": "Вкусы Шёлкового пути, приготовленные на огне."}
        r.about = {"en": "Caravan Kitchen brings the hearth of Central Asian hospitality to Tashkent: "
                         "plov from a cast-iron kazan, skewers over saxaul charcoal and bread from our tandoor.",
                   "uz": "Caravan Kitchen — Toshkentdagi O'rta Osiyo mehmondo'stligi: qozondagi osh, "
                         "saksovul cho'g'idagi shashlik va tandir noni.",
                   "ru": "Caravan Kitchen — гостеприимство Центральной Азии в Ташкенте: плов из казана, "
                         "шашлык на саксауле и хлеб из тандыра."}
        r.delivery_info = {"en": "Delivery within 7 km, 45–60 minutes. Fee 15,000 UZS.",
                           "uz": "7 km gacha yetkazib berish, 45–60 daqiqa. Narxi 15 000 so'm.",
                           "ru": "Доставка в радиусе 7 км, 45–60 минут. Стоимость 15 000 сум."}
        r.phone, r.email = "+998 71 200 00 00", "hello@caravan.example"
        r.address = "12 Amir Temur Avenue, Tashkent"
        r.latitude, r.longitude = D("41.311081"), D("69.279737")
        r.social_links = {"instagram": "https://instagram.com/", "telegram": "https://t.me/"}
        r.working_hours = [{"day": d, "open": "10:00", "close": "23:00", "closed": False} for d in range(7)]
        r.save()
        s = r.settings
        s.default_delivery_fee = D("15000")
        s.receipt_footer = {"en": "Rahmat! Thank you for dining with us.", "uz": "Rahmat! Yana kutib qolamiz.",
                            "ru": "Рахмат! Спасибо, что выбрали нас."}
        s.save()

        cats = {}
        for i, (key, name, tr, icon, station) in enumerate(CATEGORIES):
            c = Category.objects.create(restaurant=r, name=name, icon=icon, sort_order=i, default_station=station)
            CategoryTranslation.objects.bulk_create([CategoryTranslation(category=c, language=lang, name=v)
                                                     for lang, v in {**tr, "en": name}.items()])
            cats[key] = c

        onion = Addon.objects.create(restaurant=r, name="Extra sumac onion", price=D("0"),
                                     name_translations={"uz": "Qo'shimcha sumaxli piyoz",
                                                        "ru": "Доп. лук с сумахом", "en": "Extra sumac onion"})
        bread = Addon.objects.create(restaurant=r, name="Tandoor bread", price=D("6000"),
                                     name_translations={"uz": "Tandir non", "ru": "Тандырная лепёшка",
                                                        "en": "Tandoor bread"})
        yogurt = Addon.objects.create(restaurant=r, name="Herb yogurt", price=D("5000"),
                                      name_translations={"uz": "Ko'katli qatiq", "ru": "Йогурт с зеленью",
                                                         "en": "Herb yogurt"})
        products = {}
        for i, (key, cat, name, price, station, featured, (uz, ru), desc) in enumerate(PRODUCTS):
            p = Product.objects.create(restaurant=r, category=cats[cat], name=name, description=desc,
                                       price=D(price), station=station, is_featured=featured, sort_order=i,
                                       shortcut_code=f"{i + 1:02d}", sku=f"CK-{i + 1:03d}")
            ProductTranslation.objects.bulk_create([
                ProductTranslation(product=p, language="en", name=name, description=desc),
                ProductTranslation(product=p, language="uz", name=uz, description=""),
                ProductTranslation(product=p, language="ru", name=ru, description=""),
            ])
            products[key] = p
        for idx, (n, uz, ru) in enumerate([("Medium", "O'rtacha", "Средняя"), ("Well done", "Yaxshi pishgan",
                                                                               "Хорошо прожаренный")]):
            ProductVariant.objects.create(product=products["shashlik"], name=n, is_default=idx == 0,
                                          name_translations={"en": n, "uz": uz, "ru": ru}, sort_order=idx)
        for idx, (n, uz, ru, delta) in enumerate([("Beef", "Mol go'shti", "Говядина", 0),
                                                  ("Pumpkin", "Qovoq", "Тыква", -4000)]):
            ProductVariant.objects.create(product=products["samsa"], name=n, is_default=idx == 0, price_delta=D(delta),
                                          name_translations={"en": n, "uz": uz, "ru": ru}, sort_order=idx)
        products["shashlik"].addons.add(onion, bread)
        products["kebab"].addons.add(onion, bread)
        products["manti"].addons.add(yogurt)
        products["plov"].addons.add(bread)

        warehouse = s.default_warehouse
        ingredients = {}
        for name, unit, cost, threshold, qty in INGREDIENTS:
            ing = Ingredient.objects.create(restaurant=r, name=name, unit=unit, cost_per_unit=D(cost),
                                            low_stock_threshold=D(threshold))
            _apply(r, warehouse, ing, qty, "adjustment", user=owner, note="Opening stock")
            ingredients[name] = ing
        for key, lines in RECIPES.items():
            RecipeItem.objects.bulk_create([RecipeItem(product=products[key], ingredient=ingredients[n],
                                                       quantity=D(q)) for n, q in lines])
        Supplier.objects.create(restaurant=r, name="Chorsu Fresh Market", contact_name="Akmal",
                                phone="+998 90 111 22 33")
        Supplier.objects.create(restaurant=r, name="Halal Meat Co.", contact_name="Rustam", phone="+998 93 444 55 66")

        areas = [
            DiningArea.objects.create(restaurant=r, name="Main Hall", sort_order=0,
                                      name_translations={"uz": "Asosiy zal", "ru": "Основной зал", "en": "Main Hall"}),
            DiningArea.objects.create(restaurant=r, name="Terrace", sort_order=1,
                                      name_translations={"uz": "Ayvon", "ru": "Терраса", "en": "Terrace"}),
            DiningArea.objects.create(restaurant=r, name="VIP Rooms", sort_order=2,
                                      name_translations={"uz": "VIP xonalar", "ru": "VIP-комнаты", "en": "VIP Rooms"}),
        ]
        for n in range(1, 25):
            area = areas[0] if n <= 12 else areas[1] if n <= 18 else areas[2]
            t = Table.objects.create(restaurant=r, area=area, number=f"{n:02d}", seats=6 if n > 18 else 4,
                                     sort_order=n)
            QRCode.objects.create(restaurant=r, table=t)

        owner_emp = owner.employments.get(restaurant=r)
        assert is_owner(owner_emp)
        roles = {role.code: role for role in Role.objects.filter(restaurant=r)}
        staff = {}
        for username, first, last, role, position in STAFF:
            staff[username] = create_employee(r, username=username, password=password, first_name=first,
                                              last_name=last, position=position, roles=[roles[role]],
                                              actor=owner_emp)

        if opts["with_orders"]:
            self._orders(r, products, staff, owner)

        self.stdout.write(self.style.SUCCESS("Seeded Caravan Kitchen (slug: caravan-kitchen)."))
        self.stdout.write(f"Users: owner, {', '.join(u for u, *_ in STAFF)}")
        if not opts.get("password"):
            self.stdout.write(self.style.WARNING(f"Generated demo password (shown once): {password}"))

    def _orders(self, r, p, staff, owner):
        from apps.finance.models import CashAccount, PaymentMethod
        from apps.finance.services import open_shift, record_payment
        from apps.orders import services as osvc
        from apps.orders.models import Order
        from apps.orders.pricing import ItemInput as I
        from apps.tables.models import Table

        cashier = staff["cashier"].user
        open_shift(r, cash_account=CashAccount.objects.get(restaurant=r), opening_balance=D("500000"), user=cashier)
        cash = PaymentMethod.objects.get(restaurant=r, code="cash")
        card = PaymentMethod.objects.get(restaurant=r, code="card")
        tables = {t.number: t for t in Table.objects.filter(restaurant=r)}
        now = timezone.localtime()
        base = now.replace(hour=10, minute=0, second=0, microsecond=0)
        shash_medium = p["shashlik"].variants.get(name="Medium")

        history = [
            (0, "dine_in", "05", [I(p["plov"].id, 2), I(p["achichuk"].id, 2), I(p["green_tea"].id, 1)]),
            (1, "takeaway", None, [I(p["samsa"].id, 6)]),
            (2, "dine_in", "08", [I(p["shashlik"].id, 4, shash_medium.id), I(p["lemonade"].id, 2)]),
            (2, "delivery", None, [I(p["lagman"].id, 2), I(p["baklava"].id, 2)]),
            (3, "dine_in", "02", [I(p["plov"].id, 3), I(p["manti"].id, 2), I(p["green_tea"].id, 2)]),
            (5, "takeaway", None, [I(p["kebab"].id, 2), I(p["samsa"].id, 2)]),
            (6, "dine_in", "11", [I(p["shashlik"].id, 2, shash_medium.id), I(p["achichuk"].id, 1)]),
            (7, "delivery", None, [I(p["plov"].id, 2), I(p["lemonade"].id, 2)]),
            (8, "dine_in", "14", [I(p["plov"].id, 4), I(p["baklava"].id, 2), I(p["green_tea"].id, 2)]),
            (9, "takeaway", None, [I(p["manti"].id, 3), I(p["lemonade"].id, 1)]),
        ]
        for hour, kind, table, items in history:
            kwargs = {"customer": osvc.CustomerInput("Guest", "")}
            if kind == "dine_in":
                kwargs = {"table": tables[table]}
            elif kind == "delivery":
                kwargs = {"customer": osvc.CustomerInput("Timur R.", f"+99890{hour:07d}"),
                          "delivery": osvc.DeliveryInput("Chilonzor 9, house 14", courier_id=staff["courier"].id)}
            else:
                kwargs = {"customer": osvc.CustomerInput("Sardor K.", "")}
            order = osvc.create_order(r, order_type=kind, items=items, user=cashier, employee=staff["cashier"],
                                      **kwargs)
            for st in ("confirmed", "preparing", "ready", "completed"):
                osvc.advance_kitchen(order, st, user=staff["chef"].user)
            order.refresh_from_db()
            record_payment(order.bill, method=cash if hour % 2 else card, amount=order.bill.balance_due,
                           idempotency_key=f"seed-{order.id}", user=cashier)
            ts = base + timedelta(hours=hour, minutes=(hour * 7) % 50)
            Order.objects.filter(pk=order.pk).update(created_at=min(ts, now - timedelta(minutes=30)))

        # Live orders across the KDS columns, mirroring the design reference.
        live = [
            ("dine_in", "04", [I(p["shashlik"].id, 3, shash_medium.id, note="Extra sumac onion, medium"),
                               I(p["samsa"].id, 2)], None),
            ("delivery", None, [I(p["lagman"].id, 2), I(p["baklava"].id, 1)], "confirmed"),
            ("dine_in", "07", [I(p["plov"].id, 2), I(p["achichuk"].id, 1, note="No chili pepper in Achichuk"),
                               I(p["lemonade"].id, 2)], "preparing"),
            ("takeaway", None, [I(p["manti"].id, 1), I(p["lemonade"].id, 1)], "ready"),
        ]
        for kind, table, items, target in live:
            kwargs = {}
            if kind == "dine_in":
                kwargs = {"table": tables[table]}
            elif kind == "delivery":
                kwargs = {"customer": osvc.CustomerInput("Timur R.", "+998901234567"),
                          "delivery": osvc.DeliveryInput("Yunusobod 4, house 21", courier_id=staff["courier"].id)}
            else:
                kwargs = {"customer": osvc.CustomerInput("Sardor K.", "+998907654321"),
                          "pickup_time": timezone.now() + timedelta(minutes=20)}
            order = osvc.create_order(r, order_type=kind, items=items, user=cashier, employee=staff["waiter"],
                                      is_priority=kind == "delivery", **kwargs)
            if target:
                for st in ("confirmed", "preparing", "ready")[: ("confirmed", "preparing", "ready").index(target) + 1]:
                    osvc.advance_kitchen(order, st, user=staff["chef"].user)
