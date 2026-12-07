/* API shapes mirroring the backend serializers. Decimals arrive as strings. */
export type Money = string;
export type OrderType = "dine_in" | "takeaway" | "delivery";
export type OrderStatus =
  | "draft" | "pending_approval" | "new" | "confirmed" | "preparing" | "ready" | "completed" | "cancelled";
export type Station = "main" | "grill" | "bar" | "dessert";

export interface MenuVariant { id: number; name: string; price_delta: Money; is_default: boolean }
export interface MenuAddon { id: number; name: string; price: Money }
export interface MenuProduct {
  id: number; category: number; name: string; description: string; price: Money; discount_percent: Money;
  effective_price: Money; image: string | null; station: Station; prep_minutes: number; is_available: boolean;
  is_featured: boolean; shortcut_code: string; variants: MenuVariant[]; addons: MenuAddon[];
}
export interface MenuCategory { id: number; name: string; icon: string; image: string | null; sort_order: number }
export interface MenuPayload { categories: MenuCategory[]; products: MenuProduct[] }

export interface OrderItem {
  id: number; product: number; variant: number | null; product_name: string; variant_name: string;
  unit_price: Money; addons: { id: number; name: string; price: Money }[]; addons_total: Money; quantity: number;
  line_total: Money; note: string; station: Station; is_voided: boolean;
}
export interface StatusHistory { from_status: string; to_status: string; changed_by_name: string | null; note: string; created_at: string }
export interface Delivery {
  id: number; order: number; order_number: number; order_status: OrderStatus; order_total: Money;
  customer_name: string; customer_phone: string; address: string; address_details: string; fee: Money;
  courier: number | null; courier_name: string | null; status: string; assigned_at: string | null;
  picked_up_at: string | null; delivered_at: string | null; note: string; created_at: string;
}
export interface OrderSummary {
  id: number; public_id: string; number: number; order_type: OrderType; source: string; status: OrderStatus;
  is_priority: boolean; table: number | null; table_number: string | null; table_session: number | null;
  customer_name: string; customer_phone: string; items_summary: string; item_count: number; subtotal: Money;
  total: Money; bill: number | null; bill_status: string | null; created_by_name: string | null;
  created_at: string; updated_at: string;
}
export interface OrderDetail extends OrderSummary {
  items: OrderItem[]; status_history: StatusHistory[]; delivery: Delivery | null;
  tickets: { id: number; station: Station; status: OrderStatus }[]; note: string; discount_percent: Money;
  discount_amount: Money; service_charge_amount: Money; tax_amount: Money; delivery_fee: Money;
  pickup_time: string | null; cancel_reason: string; accepted_at: string | null; ready_at: string | null;
  completed_at: string | null;
}

export interface Payment {
  id: number; bill: number; bill_number: number; method: number; method_name: string; method_kind: string;
  amount: Money; tendered: Money | null; change_given: Money; status: string; payer_label: string;
  reference: string; received_by_name: string | null; created_at: string;
  refunds: { id: number; amount: Money; reason: string; created_by_name: string | null; created_at: string }[];
}
export interface Bill {
  id: number; number: number; status: string; table_session: number | null; table_number: string | null;
  order_numbers: number[]; subtotal: Money; discount_amount: Money; service_charge_amount: Money;
  tax_amount: Money; delivery_fee: Money; total: Money; paid_amount: Money; refunded_amount: Money;
  balance_due: Money; payments: Payment[]; invoice_number: string | null; created_at: string; closed_at: string | null;
}
export interface PaymentMethod { id: number; code: string; name: string; name_translations: Record<string, string>;
  kind: "cash" | "card" | "transfer" | "other"; is_active: boolean; sort_order: number }

export interface ActiveSession { id: number; opened_at: string; guests_count: number; order_count: number; total: Money; balance_due: Money }
export interface Table {
  id: number; area: number; area_name: string; number: string; seats: number;
  status: "available" | "occupied" | "reserved" | "cleaning"; is_active: boolean; sort_order: number;
  merged_into: number | null; merged_into_number: string | null; active_session: ActiveSession | null;
  qr: { token: string; url: string; created_at: string } | null;
}
export interface DiningArea { id: number; name: string; name_translations: Record<string, string>; sort_order: number; is_active: boolean; table_count?: number }
export interface TableSessionDetail {
  id: number; status: string; table: { id: number; number: string }; opened_at: string; guests_count: number;
  orders: OrderDetail[]; bill: Bill | null;
}

export interface Shift {
  id: number; number: number; terminal: string; status: "open" | "closed"; cash_account: number;
  cash_account_name: string; opened_by_name: string; opened_at: string; opening_balance: Money;
  closed_by_name: string | null; closed_at: string | null; expected_cash: Money | null; actual_cash: Money | null;
  difference: Money | null; note: string;
  summary?: { opening_balance: Money; cash_sales: Money; cash_refunds: Money; cash_in: Money; cash_out: Money;
    expected_cash: Money; actual_cash: Money | null; difference: Money | null;
    payments_by_method: { method__name: string; total: Money }[] };
}

export interface Employee {
  id: number; user: { id: number; username: string; first_name: string; last_name: string; email: string | null;
    phone: string; display_name: string; preferred_language: string };
  branch: number | null; position: string; phone: string; hired_at: string | null; is_active: boolean;
  roles: { id: number; name: string; code: string; is_owner: boolean }[]; overrides: Record<string, boolean>;
  created_at: string;
}
export interface Role { id: number; name: string; code: string; description: string; is_system: boolean;
  is_owner: boolean; permissions: string[]; employee_count: number }
export interface ModuleInfo { code: string; name: string; actions: string[]; is_core: boolean; is_enabled: boolean; in_plan?: boolean }

export interface KitchenCard {
  id: number; number: number; status: OrderStatus; order_status: OrderStatus; order_type: OrderType; source: string;
  is_priority: boolean; table: string | null; waiter: string | null; customer_name: string; pickup_time: string | null;
  courier: string | null; note: string; created_at: string; accepted_at: string | null;
  items: { id: number; name: string; variant: string; quantity: number; note: string; station: Station; addons: string[] }[];
  stations: [Station, OrderStatus][];
}
