"""Unauthenticated endpoints: public website and QR table ordering.

Tenant context comes only from trusted identifiers: the restaurant slug / verified
domain for the website, and the unguessable QR token for table ordering.
"""
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.views import menu_payload
from apps.core.exceptions import BusinessRuleError
from apps.core.i18n import pick, request_language
from apps.core.models import Domain, GalleryImage, Notification, Restaurant
from apps.core.realtime.broadcast import publish, restaurant_group
from apps.finance.models import Bill, PaymentMethod
from apps.orders import services as order_services
from apps.orders.models import Order, OrderItem
from apps.orders.views import to_items
from apps.tables.services import join_session, resolve_guest, resolve_qr

from .serializers import GuestOrderSerializer, WebsiteOrderSerializer
from .throttles import JoinThrottle, QROrderThrottle


class PublicView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []


def _restaurant(slug: str) -> Restaurant:
    return get_object_or_404(Restaurant.objects.select_related("settings"), slug=slug, is_active=True)


def _restaurant_public(r: Restaurant, lang: str, request) -> dict:
    s = r.settings

    def url(f):
        return request.build_absolute_uri(f.url) if f else None

    return {
        "slug": r.slug, "name": r.name, "tagline": pick(r.tagline, lang), "about": pick(r.about, lang),
        "delivery_info": pick(r.delivery_info, lang), "logo": url(r.logo), "cover_image": url(r.cover_image),
        "primary_color": r.primary_color, "accent_color": r.accent_color, "phone": r.phone, "email": r.email,
        "address": r.address, "latitude": r.latitude, "longitude": r.longitude, "social_links": r.social_links,
        "working_hours": r.working_hours, "currency": s.currency, "currency_decimals": s.currency_decimals,
        "languages": s.enabled_languages, "default_language": s.default_language, "order_prefix": s.order_number_prefix,
        "service_charge_rate": s.service_charge_rate, "service_charge_dine_in_only": s.service_charge_dine_in_only,
        "delivery_fee": s.default_delivery_fee, "website_ordering_enabled": s.website_ordering_enabled,
        "gallery": [{"id": g.id, "image": url(g.image), "caption": pick(g.caption, lang)}
                    for g in GalleryImage.objects.filter(restaurant=r)],
    }


class ResolveDomainView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        host = (request.query_params.get("host") or "").lower().split(":")[0]
        domain = Domain.objects.select_related("restaurant").filter(host=host, is_verified=True,
                                                                     restaurant__is_active=True).first()
        if domain is None:
            return Response({"error": {"code": "not_found", "message": "Unknown domain.", "details": {}}},
                            status=status.HTTP_404_NOT_FOUND)
        return Response({"slug": domain.restaurant.slug})


class RestaurantPublicView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, slug):
        return Response(_restaurant_public(_restaurant(slug), request_language(request), request))


class RestaurantMenuView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, slug):
        return Response(menu_payload(_restaurant(slug), request_language(request), channel="website"))


class WebsiteOrderView(PublicView):
    throttle_classes = [QROrderThrottle]

    @extend_schema(responses=OpenApiTypes.OBJECT, request=WebsiteOrderSerializer)
    def post(self, request, slug):
        restaurant = _restaurant(slug)
        if not restaurant.settings.website_ordering_enabled:
            raise BusinessRuleError("Online ordering is currently unavailable.", code="ordering_disabled")
        ser = WebsiteOrderSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        key = request.headers.get("Idempotency-Key", "")[:80]
        order = order_services.create_order(
            restaurant, order_type=d["order_type"], source="website", items=to_items(d["items"]),
            customer=order_services.CustomerInput(**d["customer"]),
            delivery=order_services.DeliveryInput(**d["delivery"]) if d.get("delivery") else None,
            pickup_time=d.get("pickup_time"), note=d["note"], idempotency_key=f"web:{key}" if key else "",
        )
        return Response(_order_public(order), status=status.HTTP_201_CREATED)


class WebsiteOrderStatusView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, slug, public_id):
        order = get_object_or_404(Order.objects.prefetch_related("items"), restaurant__slug=slug,
                                  public_id=public_id)
        return Response(_order_public(order))


def _order_public(order: Order, *, mine: bool | None = None) -> dict:
    data = {
        "public_id": order.public_id, "number": order.number, "status": order.status,
        "order_type": order.order_type, "created_at": order.created_at, "total": order.total,
        "subtotal": order.subtotal, "service_charge_amount": order.service_charge_amount,
        "discount_amount": order.discount_amount, "delivery_fee": order.delivery_fee,
        "items": [{"name": i.product_name, "variant": i.variant_name, "addons": [a["name"] for a in i.addons],
                   "quantity": i.quantity, "unit_price": i.unit_price + i.addons_total, "line_total": i.line_total,
                   "note": i.note}
                  for i in order.items.all() if not i.is_voided],
    }
    if mine is not None:
        data["mine"] = mine
    return data


# --- QR table ordering ------------------------------------------------------
def _guest(request, token):
    return resolve_guest(token, request.headers.get("X-Guest-Token"))


class QRInfoView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, token):
        qr = resolve_qr(token)
        lang = request_language(request)
        r = qr.restaurant
        data = _restaurant_public(r, lang, request)
        data["table"] = {"number": qr.table.number, "area": pick(qr.table.area.name_translations, lang,
                                                                 qr.table.area.name)}
        data["qr_auto_accept"] = r.settings.qr_auto_accept
        return Response(data)


class QRJoinView(PublicView):
    throttle_classes = [JoinThrottle]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request, token):
        existing = request.headers.get("X-Guest-Token")
        if existing:
            try:
                _, session, guest = resolve_guest(token, existing)
                return Response({"guest_token": existing, "session_id": session.id, "guest_label": guest.label})
            except BusinessRuleError:
                pass  # stale token (session ended): issue a fresh one for the new session
        _, session, raw = join_session(token)
        guest = session.guests.order_by("-created_at").first()
        return Response({"guest_token": raw, "session_id": session.id, "guest_label": guest.label},
                        status=status.HTTP_201_CREATED)


class QRMenuView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, token):
        qr = resolve_qr(token)
        return Response(menu_payload(qr.restaurant, request_language(request), channel="qr"))


class QROrdersView(PublicView):
    def get_throttles(self):
        return [QROrderThrottle()] if self.request.method == "POST" else []

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, token):
        _, session, guest = _guest(request, token)
        orders = (Order.objects.filter(table_session=session).exclude(status="draft")
                  .prefetch_related(Prefetch("items", queryset=OrderItem.objects.filter(is_voided=False)))
                  .order_by("created_at"))
        return Response([_order_public(o, mine=o.session_guest_id == guest.id) for o in orders])

    @extend_schema(responses=OpenApiTypes.OBJECT, request=GuestOrderSerializer)
    def post(self, request, token):
        qr, session, guest = _guest(request, token)
        ser = GuestOrderSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        key = request.headers.get("Idempotency-Key", "")[:60]
        order = order_services.create_order(
            qr.restaurant, order_type="dine_in", source="qr", items=to_items(ser.validated_data["items"]),
            table=session.table, table_session=session, session_guest=guest, note=ser.validated_data["note"],
            idempotency_key=f"qr:{guest.id}:{key}" if key else "",
        )
        return Response(_order_public(order, mine=True), status=status.HTTP_201_CREATED)


class QRBillView(PublicView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, token):
        _, session, guest = _guest(request, token)
        bill = Bill.objects.filter(table_session=session).exclude(status="void").first()
        orders = (Order.objects.filter(table_session=session).exclude(status__in=("draft", "cancelled"))
                  .prefetch_related("items").order_by("created_at"))
        lang = request_language(request)
        methods = {m.id: pick(m.name_translations, lang, m.name) for m in PaymentMethod.objects.filter(
            restaurant=session.restaurant)}
        return Response({
            "table": session.table.number,
            "opened_at": session.opened_at,
            "orders": [_order_public(o, mine=o.session_guest_id == guest.id) for o in orders],
            "subtotal": bill.subtotal if bill else 0,
            "discount_amount": bill.discount_amount if bill else 0,
            "service_charge_amount": bill.service_charge_amount if bill else 0,
            "tax_amount": bill.tax_amount if bill else 0,
            "total": bill.total if bill else 0,
            "paid_amount": (bill.paid_amount - bill.refunded_amount) if bill else 0,
            "balance_due": bill.balance_due if bill else 0,
            "status": bill.status if bill else "open",
            "payments": [{"method": methods.get(p.method_id), "amount": p.amount} for p in bill.payments.all()]
            if bill else [],
            "my_total": sum((o.total for o in orders if o.session_guest_id == guest.id), 0),
        })


class QRCallWaiterView(PublicView):
    throttle_classes = [JoinThrottle]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request, token):
        qr, session, _ = _guest(request, token)
        kind = request.data.get("reason") if request.data.get("reason") in ("waiter", "bill") else "waiter"
        title = f"Table {session.table.number}: " + ("bill requested" if kind == "bill" else "waiter called")
        Notification.objects.create(restaurant=qr.restaurant, module="tables", kind=f"call_{kind}", title=title,
                                    data={"table": session.table.number, "session_id": session.id})
        publish(restaurant_group(qr.restaurant_id), "table.call", {"table": session.table.number, "reason": kind})
        return Response({"ok": True})
