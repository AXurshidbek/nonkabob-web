"""Default roles created for every new restaurant."""
from apps.core.modules import ACTIONS

ALL = ACTIONS
R = ("read",)
RU = ("read", "update")
CRU = ("read", "create", "update")

DEFAULT_ROLES: dict[str, dict] = {
    "owner": {"name": "Owner", "is_owner": True, "grants": {}},
    "admin": {
        "name": "Admin",
        "grants": {m: ALL for m in (
            "dashboard", "orders", "menu", "tables", "pos", "kitchen", "qr_ordering", "delivery",
            "reservations", "finance", "inventory", "suppliers", "staff", "reports", "website", "settings",
        )},
    },
    "manager": {
        "name": "Manager",
        "grants": {
            "dashboard": R, "orders": ALL, "menu": ALL, "tables": ALL, "pos": CRU, "kitchen": RU,
            "qr_ordering": RU, "delivery": ALL, "reservations": ALL, "finance": ALL, "inventory": ALL,
            "suppliers": ALL, "staff": R, "reports": R, "website": RU, "settings": R,
        },
    },
    "cashier": {
        "name": "Cashier",
        "grants": {
            "dashboard": R, "orders": CRU, "menu": R, "tables": RU, "pos": CRU, "qr_ordering": RU,
            "delivery": CRU, "finance": CRU, "reservations": CRU,
        },
    },
    "waiter": {
        "name": "Waiter",
        "grants": {"orders": CRU, "menu": R, "tables": RU, "pos": CRU, "qr_ordering": RU, "reservations": R},
    },
    "chef": {"name": "Chef", "grants": {"kitchen": RU, "orders": R, "menu": R, "inventory": R}},
    "kitchen_manager": {
        "name": "Kitchen Manager",
        "grants": {"kitchen": RU, "orders": RU, "menu": RU, "inventory": ALL, "suppliers": CRU, "reports": R},
    },
    "delivery_staff": {"name": "Delivery Staff", "grants": {"delivery": RU, "orders": R}},
    "accountant": {
        "name": "Accountant",
        "grants": {"dashboard": R, "orders": R, "finance": ALL, "reports": R, "inventory": R, "suppliers": R},
    },
}
