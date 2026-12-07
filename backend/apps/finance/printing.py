"""Receipt printing adapter.

Physical printers (ESC/POS over network/USB, fiscal printers) need site-specific
configuration that is not available yet. The adapter interface lets a concrete
driver be added without touching business code. Until then the browser prints
the receipt payload returned by `build_receipt`.
"""
from abc import ABC, abstractmethod

from apps.core.i18n import pick


class PrintAdapter(ABC):
    @abstractmethod
    def print_receipt(self, receipt: dict, *, printer: str | None = None) -> None: ...


class BrowserPrintAdapter(PrintAdapter):
    """No server-side printing; the client renders and prints the receipt."""

    def print_receipt(self, receipt: dict, *, printer: str | None = None) -> None:
        return None


def get_adapter(restaurant) -> PrintAdapter:
    # Future: inspect restaurant.settings.printer_settings["driver"].
    return BrowserPrintAdapter()


def build_receipt(bill, lang: str = "en") -> dict:
    restaurant = bill.restaurant
    s = restaurant.settings
    lines = []
    for order in bill.orders.exclude(status__in=("cancelled", "draft")).prefetch_related("items"):
        for item in order.items.all():
            if item.is_voided:
                continue
            lines.append({"name": item.product_name, "variant": item.variant_name,
                          "addons": [a["name"] for a in item.addons], "quantity": item.quantity,
                          "unit_price": str(item.unit_price + item.addons_total), "total": str(item.line_total)})
    return {
        "restaurant": {"name": restaurant.name, "address": restaurant.address, "phone": restaurant.phone,
                       "legal_name": restaurant.legal_name},
        "bill_number": bill.number,
        "table": bill.table_session.table.number if bill.table_session_id else None,
        "order_numbers": [o.number for o in bill.orders.exclude(status="cancelled")],
        "created_at": bill.created_at,
        "lines": lines,
        "subtotal": str(bill.subtotal), "discount": str(bill.discount_amount),
        "service_charge": str(bill.service_charge_amount), "service_charge_rate": str(s.service_charge_rate),
        "tax": str(bill.tax_amount), "tax_rate": str(s.tax_rate), "tax_inclusive": s.tax_inclusive,
        "delivery_fee": str(bill.delivery_fee), "total": str(bill.total), "paid": str(bill.paid_amount),
        "refunded": str(bill.refunded_amount), "balance_due": str(bill.balance_due),
        "payments": [{"method": p.method.name, "amount": str(p.amount), "change": str(p.change_given),
                      "payer": p.payer_label} for p in bill.payments.select_related("method")],
        "currency": s.currency,
        "footer": pick(s.receipt_footer, lang, ""),
    }
