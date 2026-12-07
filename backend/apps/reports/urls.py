from django.urls import path

from . import views

urlpatterns = [
    path("reports/dashboard/", views.DashboardView.as_view(), name="dashboard"),
    path("reports/sales/", views.SalesReportView.as_view(), name="report-sales"),
    path("reports/products/", views.ProductReportView.as_view(), name="report-products"),
    path("reports/payments/", views.PaymentReportView.as_view(), name="report-payments"),
    path("reports/inventory/", views.InventoryReportView.as_view(), name="report-inventory"),
    path("reports/employees/", views.EmployeeReportView.as_view(), name="report-employees"),
]
