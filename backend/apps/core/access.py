"""Authorization engine.

Effective access = module enabled for restaurant
                 AND (owner role OR role grant OR user allow-override)
                 AND NOT user deny-override.
"""
from __future__ import annotations

from typing import TYPE_CHECKING

from .models import RestaurantModule

if TYPE_CHECKING:
    from apps.accounts.models import Employee
    from apps.core.models import Restaurant


def enabled_module_codes(restaurant: Restaurant) -> set[str]:
    cache_attr = "_enabled_modules_cache"
    cached = getattr(restaurant, cache_attr, None)
    if cached is None:
        cached = set(
            RestaurantModule.objects.filter(restaurant=restaurant, is_enabled=True).values_list(
                "module_id", flat=True
            )
        )
        setattr(restaurant, cache_attr, cached)
    return cached


def is_owner(employee: Employee) -> bool:
    cached = getattr(employee, "_is_owner_cache", None)
    if cached is None:
        cached = employee.roles.filter(is_owner=True).exists()
        employee._is_owner_cache = cached
    return cached


def effective_permission_codes(employee: Employee) -> set[str]:
    """All `module.action` codes the employee may use (ignores module availability)."""
    from apps.accounts.models import EmployeePermissionOverride, Permission, RolePermission

    cached = getattr(employee, "_perm_cache", None)
    if cached is not None:
        return cached

    if is_owner(employee):
        codes = {p.code for p in Permission.objects.all()}
    else:
        codes = {
            f"{module}.{action}"
            for module, action in RolePermission.objects.filter(
                role__in=employee.roles.all()
            ).values_list("permission__module_id", "permission__action")
        }
        for module, action, allow in EmployeePermissionOverride.objects.filter(employee=employee).values_list(
            "permission__module_id", "permission__action", "allow"
        ):
            code = f"{module}.{action}"
            if allow:
                codes.add(code)
            else:
                codes.discard(code)
    employee._perm_cache = codes
    return codes


def has_permission(employee: Employee | None, module: str, action: str) -> bool:
    if employee is None or not employee.is_active:
        return False
    if module not in enabled_module_codes(employee.restaurant):
        return False
    return f"{module}.{action}" in effective_permission_codes(employee)


def access_summary(employee: Employee) -> dict[str, list[str]]:
    """{module: [actions]} limited to enabled modules. Used by the frontend for navigation."""
    enabled = enabled_module_codes(employee.restaurant)
    result: dict[str, list[str]] = {}
    for code in sorted(effective_permission_codes(employee)):
        module, action = code.split(".", 1)
        if module in enabled:
            result.setdefault(module, []).append(action)
    return result
