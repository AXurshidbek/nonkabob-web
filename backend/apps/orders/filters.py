import django_filters

from .models import Order


class OrderFilter(django_filters.FilterSet):
    created_from = django_filters.DateFilter(field_name="created_at", lookup_expr="date__gte")
    created_to = django_filters.DateFilter(field_name="created_at", lookup_expr="date__lte")
    status = django_filters.BaseInFilter(field_name="status")

    class Meta:
        model = Order
        fields = ["status", "order_type", "source", "table", "table_session", "is_priority"]
