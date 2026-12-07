from datetime import timedelta

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit
from apps.core.exceptions import BusinessRuleError
from apps.core.viewsets import TenantModelViewSet, TenantScopedMixin

from . import services
from .models import Ingredient, Purchase, RecipeItem, Stock, StockMovement, Supplier, Warehouse
from .serializers import (
    AdjustSerializer,
    IngredientSerializer,
    MovementSerializer,
    PurchaseSerializer,
    RecipeItemReadSerializer,
    RecipeSerializer,
    StockSerializer,
    SupplierSerializer,
    TransferSerializer,
    WarehouseSerializer,
)


class WarehouseViewSet(TenantModelViewSet):
    module_code = "inventory"
    serializer_class = WarehouseSerializer
    queryset = Warehouse.objects.all()
    pagination_class = None


class IngredientViewSet(TenantModelViewSet):
    module_code = "inventory"
    serializer_class = IngredientSerializer
    queryset = Ingredient.objects.annotate(on_hand_total=Sum("stocks__quantity")).order_by("name")
    search_fields = ["name"]
    filterset_fields = ["unit", "is_active"]
    ordering_fields = ["name", "on_hand_total"]

    def perform_destroy(self, instance):
        if instance.movements.exists() or instance.recipe_items.exists():
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return
        super().perform_destroy(instance)


class StockViewSet(TenantScopedMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    module_code = "inventory"
    serializer_class = StockSerializer
    queryset = Stock.objects.select_related("ingredient", "warehouse").order_by("ingredient__name", "warehouse__name")
    filterset_fields = ["warehouse", "ingredient"]
    search_fields = ["ingredient__name"]
    action_permissions = {"adjust": "update", "transfer": "update", "low": "read", "expiring": "read"}

    @extend_schema(request=AdjustSerializer, responses=MovementSerializer)
    @action(detail=False, methods=["post"])
    def adjust(self, request):
        ser = AdjustSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        movement = services.adjust(request.restaurant, user=request.user, **ser.validated_data)
        return Response(MovementSerializer(movement).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=TransferSerializer)
    @action(detail=False, methods=["post"])
    def transfer(self, request):
        ser = TransferSerializer(data=request.data, context=self.get_serializer_context())
        ser.is_valid(raise_exception=True)
        services.transfer(request.restaurant, user=request.user, **ser.validated_data)
        return Response({"ok": True}, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"])
    def low(self, request):
        return Response(StockSerializer(services.low_stock(request.restaurant), many=True).data)

    @action(detail=False, methods=["get"])
    def expiring(self, request):
        days = min(int(request.query_params.get("days", 7)), 90)
        cutoff = timezone.localdate() + timedelta(days=days)
        rows = (StockMovement.objects.filter(restaurant=request.restaurant, kind="purchase",
                                             expiry_date__isnull=False, expiry_date__lte=cutoff,
                                             expiry_date__gte=timezone.localdate() - timedelta(days=30))
                .select_related("ingredient", "warehouse", "created_by").order_by("expiry_date"))
        return Response(MovementSerializer(rows, many=True).data)


class MovementViewSet(TenantScopedMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    module_code = "inventory"
    serializer_class = MovementSerializer
    queryset = StockMovement.objects.select_related("ingredient", "warehouse", "created_by", "order")
    filterset_fields = {"warehouse": ["exact"], "ingredient": ["exact"], "kind": ["exact"],
                        "created_at": ["date__gte", "date__lte"]}
    search_fields = ["ingredient__name", "note"]


class RecipeView(TenantScopedMixin, APIView):
    module_code = "inventory"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        product_id = request.query_params.get("product")
        qs = RecipeItem.objects.filter(product__restaurant=request.restaurant).select_related("ingredient",
                                                                                              "variant")
        if product_id:
            qs = qs.filter(product_id=product_id)
        return Response(RecipeItemReadSerializer(qs, many=True).data)

    @extend_schema(request=RecipeSerializer, responses=RecipeItemReadSerializer(many=True))
    @transaction.atomic
    def put(self, request):
        ser = RecipeSerializer(data=request.data, context={"restaurant": request.restaurant})
        ser.is_valid(raise_exception=True)
        product = ser.validated_data["product"]
        RecipeItem.objects.filter(product=product).delete()
        RecipeItem.objects.bulk_create([
            RecipeItem(product=product, variant=line.get("variant"), ingredient=line["ingredient"],
                       quantity=line["quantity"]) for line in ser.validated_data["lines"]
        ])
        audit.record(restaurant=request.restaurant, action="recipe.update", entity=product, request=request,
                     summary=f"Recipe for {product.name}: {len(ser.validated_data['lines'])} line(s)")
        qs = RecipeItem.objects.filter(product=product).select_related("ingredient", "variant")
        return Response(RecipeItemReadSerializer(qs, many=True).data)


class SupplierViewSet(TenantModelViewSet):
    module_code = "suppliers"
    serializer_class = SupplierSerializer
    queryset = Supplier.objects.all()
    search_fields = ["name", "contact_name", "phone"]
    filterset_fields = ["is_active"]

    def perform_destroy(self, instance):
        if instance.purchases.exists():
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return
        super().perform_destroy(instance)


class PurchaseViewSet(TenantModelViewSet):
    module_code = "suppliers"
    serializer_class = PurchaseSerializer
    queryset = Purchase.objects.select_related("supplier", "warehouse").prefetch_related("items__ingredient")
    filterset_fields = ["status", "supplier", "warehouse"]
    search_fields = ["=number", "supplier__name"]
    ordering_fields = ["created_at", "total"]
    action_permissions = {"receive": "update", "cancel": "update", "mark_ordered": "update"}

    def perform_destroy(self, instance):
        if instance.status == Purchase.Status.RECEIVED:
            raise BusinessRuleError("Received purchases cannot be deleted.", code="purchase_received")
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    def receive(self, request, pk=None):
        purchase = services.receive_purchase(self.get_object(), user=request.user)
        return Response(PurchaseSerializer(self.get_queryset().get(pk=purchase.pk)).data)

    @action(detail=True, methods=["post"], url_path="mark-ordered")
    def mark_ordered(self, request, pk=None):
        purchase = self.get_object()
        if purchase.status != Purchase.Status.DRAFT:
            raise BusinessRuleError("Only drafts can be marked as ordered.", code="invalid_transition")
        purchase.status = Purchase.Status.ORDERED
        purchase.save(update_fields=["status", "updated_at"])
        return Response(PurchaseSerializer(purchase).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        purchase = self.get_object()
        if purchase.status == Purchase.Status.RECEIVED:
            raise BusinessRuleError("Received purchases cannot be cancelled.", code="purchase_received")
        purchase.status = Purchase.Status.CANCELLED
        purchase.save(update_fields=["status", "updated_at"])
        audit.record(restaurant=request.restaurant, action="purchase.cancel", entity=purchase, request=request)
        return Response(PurchaseSerializer(purchase).data)
