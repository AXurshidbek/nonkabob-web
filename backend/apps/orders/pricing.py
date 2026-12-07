"""Server-side price computation. Client-sent prices are never trusted."""
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from apps.catalog.models import Addon, Product, ProductVariant
from apps.core.exceptions import BusinessRuleError

CENT = Decimal("0.01")
HUNDRED = Decimal("100")


def q(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def round_for_currency(value: Decimal, settings) -> Decimal:
    mode = settings.rounding_mode
    if mode == "nearest_100":
        return (value / 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * 100
    if mode == "nearest_1000":
        return (value / 1000).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * 1000
    exp = Decimal(1).scaleb(-settings.currency_decimals)
    return value.quantize(exp, rounding=ROUND_HALF_UP)


@dataclass
class ItemInput:
    product_id: int
    quantity: int
    variant_id: int | None = None
    addon_ids: list[int] = field(default_factory=list)
    note: str = ""


@dataclass
class PricedLine:
    product: Product
    variant: ProductVariant | None
    addons: list[Addon]
    quantity: int
    unit_price: Decimal
    addons_total: Decimal
    line_total: Decimal
    note: str

    @property
    def addon_snapshot(self) -> list[dict]:
        return [{"id": a.id, "name": a.name, "price": str(a.price)} for a in self.addons]


def price_items(restaurant, items: list[ItemInput], *, channel: str = "pos") -> list[PricedLine]:
    if not items:
        raise BusinessRuleError("Order must contain at least one item.", code="empty_order")

    product_ids = {i.product_id for i in items}
    products = {
        p.id: p
        for p in Product.objects.filter(restaurant=restaurant, id__in=product_ids, is_active=True)
        .select_related("category")
        .prefetch_related("addons", "variants")
    }
    lines: list[PricedLine] = []
    for item in items:
        if item.quantity < 1 or item.quantity > 999:
            raise BusinessRuleError("Quantity must be between 1 and 999.", code="invalid_quantity")
        product = products.get(item.product_id)
        if product is None:
            raise BusinessRuleError("Product not found.", code="product_not_found",
                                    details={"product_id": item.product_id})
        if not product.is_available:
            raise BusinessRuleError(f"{product.name} is not available right now.", code="product_unavailable",
                                    details={"product_id": product.id})
        if channel == "qr" and not product.show_on_qr:
            raise BusinessRuleError("Product not orderable via QR.", code="product_unavailable")
        if channel == "website" and not product.show_on_website:
            raise BusinessRuleError("Product not orderable online.", code="product_unavailable")

        variant = None
        if item.variant_id:
            variant = next((v for v in product.variants.all() if v.id == item.variant_id), None)
            if variant is None or not variant.is_available:
                raise BusinessRuleError("Invalid variant.", code="invalid_variant",
                                        details={"product_id": product.id})

        allowed_addons = {a.id: a for a in product.addons.all() if a.is_available}
        addons: list[Addon] = []
        for addon_id in dict.fromkeys(item.addon_ids):
            addon = allowed_addons.get(addon_id)
            if addon is None:
                raise BusinessRuleError("Invalid add-on.", code="invalid_addon", details={"addon_id": addon_id})
            addons.append(addon)

        base = product.price + (variant.price_delta if variant else Decimal("0"))
        if product.discount_percent:
            base = base * (HUNDRED - product.discount_percent) / HUNDRED
        unit_price = q(base)
        addons_total = q(sum((a.price for a in addons), Decimal("0")))
        line_total = q((unit_price + addons_total) * item.quantity)
        lines.append(PricedLine(product, variant, addons, item.quantity, unit_price, addons_total,
                                line_total, item.note[:255]))
    return lines


@dataclass
class Totals:
    subtotal: Decimal
    discount_amount: Decimal
    service_charge_amount: Decimal
    tax_amount: Decimal
    delivery_fee: Decimal
    total: Decimal


def compute_totals(*, subtotal: Decimal, discount_percent: Decimal, order_type: str, delivery_fee: Decimal,
                   settings) -> Totals:
    subtotal = q(subtotal)
    discount = q(subtotal * discount_percent / HUNDRED) if discount_percent else Decimal("0.00")
    net = subtotal - discount
    applies_service = order_type == "dine_in" or not settings.service_charge_dine_in_only
    service = q(net * settings.service_charge_rate / HUNDRED) if applies_service else Decimal("0.00")
    taxable = net + service
    rate = settings.tax_rate
    if rate:
        if settings.tax_inclusive:
            tax = q(taxable - taxable / (1 + rate / HUNDRED))
            extra_tax = Decimal("0")
        else:
            tax = q(taxable * rate / HUNDRED)
            extra_tax = tax
    else:
        tax, extra_tax = Decimal("0.00"), Decimal("0")
    total = round_for_currency(taxable + extra_tax + delivery_fee, settings)
    return Totals(subtotal, discount, service, tax, q(delivery_fee), q(total))
