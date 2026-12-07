from django.db import transaction

from apps.core import audit
from apps.core.access import effective_permission_codes, is_owner
from apps.core.exceptions import BusinessRuleError
from apps.core.models import Module

from .defaults import DEFAULT_ROLES
from .models import Employee, EmployeePermissionOverride, EmployeeRole, Permission, Role, RolePermission, User


def ensure_permission_catalog() -> None:
    from apps.core.modules import MODULES

    for m in MODULES:
        module, _ = Module.objects.update_or_create(
            code=m.code, defaults={"name": m.name, "is_core": m.is_core, "actions": list(m.actions),
                                   "sort_order": m.sort_order},
        )
        for action in m.actions:
            Permission.objects.get_or_create(module=module, action=action)


def create_default_roles(restaurant) -> dict[str, Role]:
    perms = {p.code: p for p in Permission.objects.select_related("module")}
    roles = {}
    for code, spec in DEFAULT_ROLES.items():
        role, created = Role.objects.get_or_create(
            restaurant=restaurant, code=code,
            defaults={"name": spec["name"], "is_system": True, "is_owner": spec.get("is_owner", False)},
        )
        if created:
            RolePermission.objects.bulk_create([
                RolePermission(role=role, permission=perms[f"{module}.{action}"])
                for module, actions in spec["grants"].items()
                for action in actions
                if f"{module}.{action}" in perms
            ])
        roles[code] = role
    return roles


def _guard_grants(actor: Employee, codes: set[str]) -> None:
    """Non-owners may only grant permissions they themselves hold (no privilege escalation)."""
    if is_owner(actor):
        return
    missing = codes - effective_permission_codes(actor)
    if missing:
        raise BusinessRuleError("You cannot grant permissions you do not have.", code="privilege_escalation",
                                details={"permissions": sorted(missing)})


@transaction.atomic
def set_role_permissions(role: Role, codes: set[str], *, actor: Employee, request=None) -> Role:
    if role.is_owner:
        raise BusinessRuleError("The Owner role always has full access and cannot be edited.",
                                code="owner_role_locked")
    valid = {p.code: p for p in Permission.objects.select_related("module")}
    unknown = codes - set(valid)
    if unknown:
        raise BusinessRuleError("Unknown permissions.", code="unknown_permission",
                                details={"permissions": sorted(unknown)})
    current = {f"{m}.{a}" for m, a in role.role_permissions.values_list("permission__module_id",
                                                                         "permission__action")}
    _guard_grants(actor, codes - current)
    role.role_permissions.exclude(permission__in=[valid[c] for c in codes]).delete()
    RolePermission.objects.bulk_create(
        [RolePermission(role=role, permission=valid[c]) for c in codes - current], ignore_conflicts=True
    )
    audit.record(restaurant=role.restaurant, action="role.permissions", entity=role, request=request,
                 summary=f"Permissions updated for {role.name}",
                 changes={"added": sorted(codes - current), "removed": sorted(current - codes)})
    return role


def _owner_count(restaurant) -> int:
    return Employee.objects.filter(restaurant=restaurant, is_active=True, roles__is_owner=True).distinct().count()


@transaction.atomic
def set_employee_roles(employee: Employee, roles: list[Role], *, actor: Employee, request=None) -> Employee:
    for role in roles:
        if role.restaurant_id != employee.restaurant_id:
            raise BusinessRuleError("Role not found.", code="not_found")
    wants_owner = any(r.is_owner for r in roles)
    had_owner = employee.roles.filter(is_owner=True).exists()
    if (wants_owner or had_owner) and not is_owner(actor):
        raise BusinessRuleError("Only an owner can assign or remove the Owner role.", code="owner_only")
    if had_owner and not wants_owner and _owner_count(employee.restaurant) <= 1:
        raise BusinessRuleError("A restaurant must keep at least one active owner.", code="last_owner")
    granted = set()
    for role in roles:
        granted |= {f"{m}.{a}" for m, a in role.role_permissions.values_list("permission__module_id",
                                                                             "permission__action")}
    _guard_grants(actor, granted)
    EmployeeRole.objects.filter(employee=employee).exclude(role__in=roles).delete()
    for role in roles:
        EmployeeRole.objects.get_or_create(employee=employee, role=role)
    audit.record(restaurant=employee.restaurant, action="employee.roles", entity=employee, request=request,
                 summary=f"Roles for {employee}: {', '.join(r.name for r in roles)}")
    return employee


@transaction.atomic
def set_overrides(employee: Employee, overrides: dict[str, bool], *, actor: Employee, request=None) -> None:
    valid = {p.code: p for p in Permission.objects.select_related("module")}
    unknown = set(overrides) - set(valid)
    if unknown:
        raise BusinessRuleError("Unknown permissions.", code="unknown_permission")
    _guard_grants(actor, {c for c, allow in overrides.items() if allow})
    employee.permission_overrides.all().delete()
    EmployeePermissionOverride.objects.bulk_create(
        [EmployeePermissionOverride(employee=employee, permission=valid[c], allow=a) for c, a in overrides.items()]
    )
    audit.record(restaurant=employee.restaurant, action="employee.overrides", entity=employee, request=request,
                 changes={k: v for k, v in overrides.items()})


@transaction.atomic
def create_employee(restaurant, *, username: str, password: str, first_name: str, last_name: str = "",
                    email: str = "", phone: str = "", position: str = "", branch=None, roles: list[Role],
                    actor: Employee, request=None) -> Employee:
    from django.contrib.auth.password_validation import validate_password

    user = User.objects.filter(username=username).first()
    if user is None:
        validate_password(password)
        user = User(username=username, first_name=first_name, last_name=last_name, email=email or None,
                    phone=phone)
        user.set_password(password)
        user.save()
    elif Employee.objects.filter(restaurant=restaurant, user=user).exists():
        raise BusinessRuleError("This user is already an employee here.", code="duplicate_employee")
    else:
        # Existing global user joining another restaurant: credentials are not changed.
        pass
    employee = Employee.objects.create(restaurant=restaurant, user=user, branch=branch, position=position,
                                       phone=phone)
    set_employee_roles(employee, roles, actor=actor, request=request)
    audit.record(restaurant=restaurant, action="employee.create", entity=employee, request=request,
                 summary=f"Added {user.display_name}")
    return employee


@transaction.atomic
def set_active(employee: Employee, active: bool, *, actor: Employee, request=None) -> Employee:
    if employee.pk == actor.pk and not active:
        raise BusinessRuleError("You cannot deactivate yourself.", code="self_deactivate")
    if not active and employee.roles.filter(is_owner=True).exists():
        if not is_owner(actor):
            raise BusinessRuleError("Only an owner can deactivate an owner.", code="owner_only")
        if _owner_count(employee.restaurant) <= 1:
            raise BusinessRuleError("A restaurant must keep at least one active owner.", code="last_owner")
    employee.is_active = active
    employee.save(update_fields=["is_active", "updated_at"])
    audit.record(restaurant=employee.restaurant, action="employee.activate" if active else "employee.deactivate",
                 entity=employee, request=request, summary=str(employee))
    return employee
