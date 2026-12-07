from django.db.models import Count, Prefetch
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from apps.core.exceptions import BusinessRuleError
from apps.core.i18n import request_language
from apps.core.viewsets import TenantModelViewSet

from .models import Addon, Category, Product, ProductVariant
from .serializers import (
    AddonSerializer,
    CategorySerializer,
    MenuCategorySerializer,
    MenuProductSerializer,
    ProductSerializer,
)


def menu_payload(restaurant, lang: str, *, channel: str | None = None) -> dict:
    products = (
        Product.objects.filter(restaurant=restaurant, is_active=True, category__is_active=True)
        .select_related("category")
        .prefetch_related("translations", Prefetch("variants", queryset=ProductVariant.objects.all()), "addons")
    )
    if channel == "qr":
        products = products.filter(show_on_qr=True)
    elif channel == "website":
        products = products.filter(show_on_website=True)
    categories = Category.objects.filter(restaurant=restaurant, is_active=True).prefetch_related("translations")
    ctx = {"lang": lang}
    used = set(products.values_list("category_id", flat=True))
    return {
        "categories": MenuCategorySerializer([c for c in categories if c.id in used], many=True, context=ctx).data,
        "products": MenuProductSerializer(products, many=True, context=ctx).data,
    }


class CategoryViewSet(TenantModelViewSet):
    module_code = "menu"
    serializer_class = CategorySerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    queryset = Category.objects.prefetch_related("translations").annotate(product_count=Count("products"))
    search_fields = ["name", "translations__name"]
    ordering_fields = ["sort_order", "name"]
    pagination_class = None

    def perform_destroy(self, instance):
        if instance.products.exists():
            raise BusinessRuleError("Move or delete this category's products first.", code="category_in_use")
        super().perform_destroy(instance)


class ProductViewSet(TenantModelViewSet):
    module_code = "menu"
    serializer_class = ProductSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    queryset = Product.objects.select_related("category").prefetch_related("translations", "variants", "addons")
    filterset_fields = ["category", "is_available", "is_active", "station", "is_featured"]
    search_fields = ["name", "sku", "shortcut_code", "translations__name"]
    ordering_fields = ["name", "price", "sort_order", "created_at"]
    action_permissions = {"availability": "update", "menu": "pos.read"}

    def perform_destroy(self, instance):
        if instance.orderitem_set.exists():
            # Preserve order history: archive instead of delete.
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    def availability(self, request, pk=None):
        product = self.get_object()
        product.is_available = bool(request.data.get("is_available", not product.is_available))
        product.save(update_fields=["is_available", "updated_at"])
        return Response(ProductSerializer(product, context=self.get_serializer_context()).data)

    @action(detail=False, methods=["get"])
    def menu(self, request):
        """Localized menu for the POS (all active products, including sold-out ones flagged)."""
        return Response(menu_payload(request.restaurant, request_language(request)))


class AddonViewSet(TenantModelViewSet):
    module_code = "menu"
    serializer_class = AddonSerializer
    queryset = Addon.objects.all()
    search_fields = ["name"]
    pagination_class = None


