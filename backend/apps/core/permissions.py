from rest_framework.permissions import BasePermission

from .access import has_permission
from .tenancy import resolve_employee

DEFAULT_ACTION_MAP = {
    "list": "read",
    "retrieve": "read",
    "create": "create",
    "update": "update",
    "partial_update": "update",
    "destroy": "delete",
    "metadata": "read",
}


class ModulePermission(BasePermission):
    """Enforces tenant membership + module availability + role permission.

    Views declare `module_code` and optionally `action_permissions`
    ({view_action: "module.action" | "action"}) for custom actions.
    """

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view) -> bool:
        employee = resolve_employee(request)
        required = required_permission(view, request)
        if required is None:
            return True
        module, action = required
        return has_permission(employee, module, action)


def required_permission(view, request) -> tuple[str, str] | None:
    view_action = getattr(view, "action", None) or request.method.lower()
    custom = getattr(view, "action_permissions", {}) or {}
    spec = custom.get(view_action)
    if spec is None:
        spec = DEFAULT_ACTION_MAP.get(view_action)
        if spec is None:
            spec = "read" if request.method in ("GET", "HEAD", "OPTIONS") else "update"
    if spec == "*":
        return None
    if "." in spec:
        module, action = spec.split(".", 1)
        return module, action
    module = getattr(view, "module_code", None)
    if not module:
        raise RuntimeError(f"{view.__class__.__name__} must declare module_code")
    return module, spec


class IsTenantMember(BasePermission):
    def has_permission(self, request, view) -> bool:
        resolve_employee(request)
        return True
