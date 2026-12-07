from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("menu/categories", views.CategoryViewSet, basename="category")
router.register("menu/products", views.ProductViewSet, basename="product")
router.register("menu/addons", views.AddonViewSet, basename="addon")
urlpatterns = router.urls
