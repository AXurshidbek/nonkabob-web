from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("orders", views.OrderViewSet, basename="order")
router.register("deliveries", views.DeliveryViewSet, basename="delivery")
router.register("customers", views.CustomerViewSet, basename="customer")

urlpatterns = [
    path("kitchen/board/", views.KitchenBoardView.as_view(), name="kitchen-board"),
    path("kitchen/orders/<int:pk>/advance/", views.KitchenAdvanceView.as_view(), name="kitchen-advance"),
    path("pos/sessions/<int:pk>/", views.TableSessionView.as_view(), name="pos-session"),
    *router.urls,
]
