from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("finance/payment-methods", views.PaymentMethodViewSet, basename="payment-method")
router.register("finance/bills", views.BillViewSet, basename="bill")
router.register("finance/payments", views.PaymentViewSet, basename="payment")
router.register("finance/invoices", views.InvoiceViewSet, basename="invoice")
router.register("finance/cash-accounts", views.CashAccountViewSet, basename="cash-account")
router.register("pos/shifts", views.ShiftViewSet, basename="shift")
urlpatterns = router.urls
