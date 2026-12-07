from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("inventory/warehouses", views.WarehouseViewSet, basename="warehouse")
router.register("inventory/ingredients", views.IngredientViewSet, basename="ingredient")
router.register("inventory/stock", views.StockViewSet, basename="stock")
router.register("inventory/movements", views.MovementViewSet, basename="movement")
router.register("inventory/suppliers", views.SupplierViewSet, basename="supplier")
router.register("inventory/purchases", views.PurchaseViewSet, basename="purchase")

urlpatterns = [
    path("inventory/recipes/", views.RecipeView.as_view(), name="recipes"),
    *router.urls,
]
