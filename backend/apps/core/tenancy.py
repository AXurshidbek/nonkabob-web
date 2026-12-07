"""Tenant resolution.

For staff APIs the restaurant comes only from the authenticated user's active
`Employee` memberships. A client may *select* one of its memberships with the
`X-Restaurant` header (restaurant slug); it can never name a restaurant it is
not a member of.
"""
from rest_framework.exceptions import NotAuthenticated, PermissionDenied


def resolve_employee(request):
    if hasattr(request, "_employee_resolved"):
        return request.employee

    from apps.accounts.models import Employee

    user = request.user
    if not user or not user.is_authenticated:
        raise NotAuthenticated()

    memberships = Employee.objects.select_related("restaurant", "branch", "user").filter(
        user=user, is_active=True, restaurant__is_active=True
    )
    slug = request.headers.get("X-Restaurant")
    if slug:
        memberships = memberships.filter(restaurant__slug=slug)
    employee = memberships.order_by("created_at").first()
    if employee is None:
        raise PermissionDenied("You are not a member of this restaurant.")

    request.employee = employee
    request.restaurant = employee.restaurant
    request._employee_resolved = True
    # DRF wraps the Django request; expose tenant on both.
    django_request = getattr(request, "_request", None)
    if django_request is not None:
        django_request.employee = employee
        django_request.restaurant = employee.restaurant
    return employee
