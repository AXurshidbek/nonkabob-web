from datetime import date, timedelta

from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.exceptions import BusinessRuleError
from apps.core.viewsets import TenantScopedMixin

from . import services


def _date(value: str | None, default: date) -> date:
    if not value:
        return default
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise BusinessRuleError("Dates must be YYYY-MM-DD.", code="invalid_date") from exc


def _range(request) -> tuple[date, date]:
    today = timezone.localdate()
    start = _date(request.query_params.get("from"), today - timedelta(days=6))
    end = _date(request.query_params.get("to"), today)
    if start > end or (end - start).days > 366:
        raise BusinessRuleError("Invalid date range (max 366 days).", code="invalid_range")
    return start, end


class DashboardView(TenantScopedMixin, APIView):
    module_code = "dashboard"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(services.dashboard(request.restaurant,
                                           _date(request.query_params.get("date"), timezone.localdate())))


class _ReportView(TenantScopedMixin, APIView):
    module_code = "reports"
    report = staticmethod(lambda restaurant, start, end: None)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        start, end = _range(request)
        return Response({"from": start, "to": end, "data": self.report(request.restaurant, start, end)})


class SalesReportView(_ReportView):
    report = staticmethod(services.sales)


class ProductReportView(_ReportView):
    report = staticmethod(services.products)


class PaymentReportView(_ReportView):
    report = staticmethod(services.payments)


class InventoryReportView(_ReportView):
    report = staticmethod(services.inventory)


class EmployeeReportView(_ReportView):
    report = staticmethod(services.employees)
