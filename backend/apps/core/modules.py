"""Catalog of platform modules.

A module is a unit of functionality that a restaurant can have enabled or
disabled (`RestaurantModule`) and that roles are granted actions on
(`RolePermission`). Core modules can never be disabled.
"""
from dataclasses import dataclass

ACTIONS = ("read", "create", "update", "delete")


@dataclass(frozen=True)
class ModuleDef:
    code: str
    name: str
    is_core: bool = False
    actions: tuple[str, ...] = ACTIONS
    sort_order: int = 0


MODULES: tuple[ModuleDef, ...] = (
    ModuleDef("dashboard", "Dashboard", is_core=True, actions=("read",), sort_order=1),
    ModuleDef("orders", "Orders", is_core=True, sort_order=2),
    ModuleDef("menu", "Menu", is_core=True, sort_order=3),
    ModuleDef("tables", "Tables & QR", is_core=True, sort_order=4),
    ModuleDef("pos", "POS", sort_order=5, actions=("read", "create", "update")),
    ModuleDef("kitchen", "Kitchen Display", sort_order=6, actions=("read", "update")),
    ModuleDef("qr_ordering", "QR Ordering", sort_order=7, actions=("read", "update")),
    ModuleDef("delivery", "Delivery", sort_order=8),
    ModuleDef("reservations", "Reservations", sort_order=9),
    ModuleDef("finance", "Invoices & Payments", sort_order=10),
    ModuleDef("inventory", "Inventory", sort_order=11),
    ModuleDef("suppliers", "Suppliers & Purchases", sort_order=12),
    ModuleDef("staff", "Staff & Roles", is_core=True, sort_order=13),
    ModuleDef("reports", "Reports", sort_order=14, actions=("read",)),
    ModuleDef("website", "Website", sort_order=15, actions=("read", "update")),
    ModuleDef("settings", "Settings", is_core=True, actions=("read", "update"), sort_order=16),
)

MODULES_BY_CODE = {m.code: m for m in MODULES}
