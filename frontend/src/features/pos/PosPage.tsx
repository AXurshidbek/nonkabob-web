import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Banknote, BellRing, ClipboardList, LayoutGrid, Map, Percent, Pause, Receipt, Search, ShoppingBag,
  SplitSquareHorizontal, StickyNote, Trash2, UtensilsCrossed,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ProductOptions, QtyStepper, defaultSelection, needsOptions, type ProductSelection } from "@/components/menu/ProductOptions";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, Drawer } from "@/components/ui/dialog";
import { DropdownContent, DropdownLabel, DropdownMenu, DropdownTrigger } from "@/components/ui/dropdown";
import { Input, Select, Textarea } from "@/components/ui/input";
import { CategoryIcon, DishImage, KeyValue, LanguageSwitch, Segmented } from "@/components/ui/misc";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { api, errorMessage, type Page } from "@/lib/api";
import { money, time, orderNo } from "@/lib/format";
import { useStaffLiveUpdates } from "@/lib/realtime";
import type { MenuPayload, MenuProduct, OrderDetail, OrderSummary, OrderType, TableSessionDetail } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAuthStore, useCan } from "@/stores/auth";
import { CheckoutDialog } from "./CheckoutDialog";
import { FloorPlanDialog } from "./FloorPlanDialog";
import { linesToPayload, usePosStore } from "./posStore";
import { ShiftDialog, useCurrentShift } from "./ShiftDialog";

function useMenu() {
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ["pos", "menu", i18n.language],
    queryFn: () => api.get<MenuPayload>("/menu/products/menu/", { lang: i18n.language }),
    staleTime: 5 * 60_000,
  });
}

function ProductCard({ p, onAdd }: { p: MenuProduct; onAdd: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={!p.is_available}
      className="group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface text-left shadow-card transition hover:border-brand-700 active:scale-[0.98] disabled:opacity-50"
    >
      <DishImage src={p.image} name={p.name} station={p.station} className="aspect-[4/3] w-full text-2xl" />
      <div className="flex flex-1 flex-col gap-1 px-2.5 py-2">
        <span className="line-clamp-2 text-[13px] leading-tight font-bold text-ink">{p.name}</span>
        <span className="num mt-auto text-xs text-ink-2">{money(p.effective_price)}</span>
      </div>
      {p.shortcut_code && <span className="num absolute top-1.5 left-1.5 rounded bg-surface/90 px-1 text-[10px] text-muted">{p.shortcut_code}</span>}
      {!p.is_available && (
        <span className="absolute inset-x-0 top-1/3 mx-auto w-fit rounded bg-ink/80 px-2 py-0.5 text-[11px] font-semibold text-white">{t("pos.unavailable")}</span>
      )}
    </button>
  );
}

function ExistingOrders({ sessionId }: { sessionId: number }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["pos", "session", sessionId], queryFn: () => api.get<TableSessionDetail>(`/pos/sessions/${sessionId}/`) });
  if (!q.data || q.data.orders.length === 0) return null;
  return (
    <div className="border-b border-line bg-canvas/60 px-4 py-2.5">
      <p className="mb-1.5 text-[11px] font-bold tracking-wide text-muted uppercase">{t("pos.existingOrders")}</p>
      <ul className="space-y-1">
        {q.data.orders.filter((o) => o.status !== "cancelled").map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate">
              <span className="num font-semibold text-ink">{orderNo(o.number)}</span>{" "}
              <span className="text-ink-2">{o.items.map((i) => `${i.quantity}× ${i.product_name}`).join(", ")}</span>
            </span>
            <StatusBadge status={o.status} />
          </li>
        ))}
      </ul>
      {q.data.bill && (
        <KeyValue className="mt-2 border-t border-line pt-1.5 text-xs" label={t("pos.tableBill")} value={money(q.data.bill.balance_due)} />
      )}
    </div>
  );
}

function OrderPanel({ onCheckout }: { onCheckout: (billId: number) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const allowed = useCan();
  const restaurant = useAuthStore((s) => s.session?.restaurant);
  const store = usePosStore();
  const [noteOpen, setNoteOpen] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const tables = useQuery({ queryKey: ["tables", "list"], queryFn: () => api.get<{ id: number; active_session: { id: number } | null }[]>("/tables/tables/", { is_active: true }) });
  const couriers = useQuery({ queryKey: ["couriers"], queryFn: () => api.get<{ id: number; name: string }[]>("/deliveries/couriers/"), enabled: store.orderType === "delivery" });
  const session = tables.data?.find((x) => x.id === store.tableId)?.active_session ?? null;

  const subtotal = store.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const discount = (subtotal * store.discountPercent) / 100;
  const serviceApplies = store.orderType === "dine_in" || !restaurant?.service_charge_dine_in_only;
  const rate = Number(restaurant?.service_charge_rate ?? 0);
  const service = serviceApplies ? ((subtotal - discount) * rate) / 100 : 0;
  const deliveryFee = store.orderType === "delivery" ? Number(restaurant?.default_delivery_fee ?? 0) : 0;
  const total = subtotal - discount + service + deliveryFee;

  const submit = useMutation({
    mutationFn: async (mode: "send" | "hold" | "pay") => {
      const items = linesToPayload(store.lines);
      if (store.draftOrderId) {
        await api.put(`/orders/${store.draftOrderId}/edit/`, { items });
        if (Number(store.discountPercent)) await api.post(`/orders/${store.draftOrderId}/discount/`, { discount_percent: store.discountPercent });
        if (mode === "hold") return api.get<OrderDetail>(`/orders/${store.draftOrderId}/`);
        return api.post<OrderDetail>(`/orders/${store.draftOrderId}/send/`);
      }
      return api.post<OrderDetail>("/orders/", {
        order_type: store.orderType,
        table: store.orderType === "dine_in" ? store.tableId : null,
        items,
        customer: { name: store.customerName, phone: store.customerPhone },
        delivery: store.orderType === "delivery"
          ? { address: store.address, address_details: store.addressDetails, courier_id: store.courierId }
          : undefined,
        pickup_time: store.orderType === "takeaway" && store.pickupTime ? new Date(store.pickupTime).toISOString() : null,
        note: store.note,
        discount_percent: store.discountPercent,
        hold: mode === "hold",
      }, { idempotencyKey: store.idempotencyKey });
    },
    onSuccess: (order, mode) => {
      qc.invalidateQueries({ queryKey: ["pos"] });
      qc.invalidateQueries({ queryKey: ["tables"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      const keepTable = store.orderType === "dine_in" ? { id: store.tableId, n: store.tableNumber } : null;
      store.reset();
      if (keepTable) store.setTable(keepTable.id, keepTable.n);
      toast.success(mode === "hold" ? t("pos.orderHeld") : t("pos.sentToKitchen", { number: order.number }));
      if (mode === "pay" && order.bill) onCheckout(order.bill);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const sessionDetail = useQuery({
    queryKey: ["pos", "session", session?.id],
    queryFn: () => api.get<TableSessionDetail>(`/pos/sessions/${session!.id}/`),
    enabled: !!session,
  });
  const canSubmit = store.lines.length > 0 && (store.orderType !== "dine_in" || store.tableId) &&
    (store.orderType !== "takeaway" || store.customerName.trim()) &&
    (store.orderType !== "delivery" || (store.address.trim() && store.customerPhone.trim()));
  const billId = sessionDetail.data?.bill?.id;
  const payTotal = store.lines.length ? total + Number(sessionDetail.data?.bill?.balance_due ?? 0) : Number(sessionDetail.data?.bill?.balance_due ?? 0);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[15px] font-extrabold text-ink">
            {store.draftOrderNumber ? t("pos.editOrder", { number: store.draftOrderNumber }) : t("pos.currentOrder")}
          </h2>
          <p className="text-xs text-muted">
            {t(`orderType.${store.orderType}`)}
            {store.orderType === "dine_in" && ` · ${store.tableNumber ? t("orders.tableN", { n: store.tableNumber }) : t("pos.noTable")}`}
          </p>
        </div>
        {store.lines.length > 0 && (
          <Button variant="ghost" size="icon-sm" onClick={() => store.reset()} aria-label={t("common.delete")}>
            <Trash2 />
          </Button>
        )}
      </div>

      {store.orderType === "takeaway" && (
        <div className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3">
          <Input placeholder={t("pos.customerName")} value={store.customerName} onChange={(e) => store.patch({ customerName: e.target.value })} />
          <Input placeholder={t("pos.customerPhone")} value={store.customerPhone} onChange={(e) => store.patch({ customerPhone: e.target.value })} />
          <Input type="datetime-local" className="col-span-2" aria-label={t("pos.pickupTime")} value={store.pickupTime} onChange={(e) => store.patch({ pickupTime: e.target.value })} />
        </div>
      )}
      {store.orderType === "delivery" && (
        <div className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3">
          <Input placeholder={t("pos.customerName")} value={store.customerName} onChange={(e) => store.patch({ customerName: e.target.value })} />
          <Input placeholder={t("pos.customerPhone")} value={store.customerPhone} onChange={(e) => store.patch({ customerPhone: e.target.value })} />
          <Input className="col-span-2" placeholder={t("pos.deliveryAddress")} value={store.address} onChange={(e) => store.patch({ address: e.target.value })} />
          <Input placeholder={t("pos.addressDetails")} value={store.addressDetails} onChange={(e) => store.patch({ addressDetails: e.target.value })} />
          <Select value={store.courierId ?? ""} onChange={(e) => store.patch({ courierId: e.target.value ? Number(e.target.value) : null })} aria-label={t("pos.courier")}>
            <option value="">{t("pos.unassigned")}</option>
            {couriers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
      )}

      {session && <ExistingOrders sessionId={session.id} />}

      <div className="scrollbar-thin flex-1 overflow-y-auto">
        {store.lines.length === 0 ? (
          <EmptyState icon={<ShoppingBag className="size-5" />} title={t("pos.emptyCart")} className="py-16" />
        ) : (
          <ul className="divide-y divide-line">
            {store.lines.map((l) => (
              <li key={l.key} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold text-ink">{l.name}</p>
                  {(l.addonNames.length > 0 || l.variantName || l.note) && (
                    <p className="truncate text-[11px] text-muted">{[...l.addonNames, l.variantName, l.note].filter(Boolean).join(" · ")}</p>
                  )}
                </div>
                <QtyStepper size="sm" value={l.quantity} onChange={(n) => store.setQty(l.key, n)} />
                <span className="num w-20 text-right text-xs font-semibold text-ink">{money(l.unitPrice * l.quantity, { bare: true })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-2.5">
        <Button variant="secondary" size="xs" onClick={() => setNoteOpen(true)}>
          <StickyNote /> {t("pos.orderNote")}{store.note && " •"}
        </Button>
        {allowed("pos", "update") && (
          <Button variant="secondary" size="xs" onClick={() => setDiscountOpen(true)}>
            <Percent /> {t("pos.discount")}{store.discountPercent ? ` ${store.discountPercent}%` : ""}
          </Button>
        )}
        <Button variant="secondary" size="xs" disabled={!billId} onClick={() => billId && onCheckout(billId)}>
          <SplitSquareHorizontal /> {t("pos.splitBill")}
        </Button>
        {store.lines.length > 0 && (
          <Button variant="secondary" size="xs" loading={submit.isPending && submit.variables === "hold"} onClick={() => submit.mutate("hold")} disabled={!canSubmit}>
            <Pause /> {t("pos.hold")}
          </Button>
        )}
      </div>

      <div className="space-y-1 border-t border-line bg-canvas/70 px-4 py-3">
        <KeyValue label={t("common.subtotal")} value={money(subtotal)} className="text-xs" />
        {discount > 0 && <KeyValue label={`${t("common.discount")} (${store.discountPercent}%)`} value={`−${money(discount)}`} className="text-xs" />}
        {service > 0 && <KeyValue label={t("common.serviceCharge", { rate })} value={money(service)} className="text-xs" />}
        {deliveryFee > 0 && <KeyValue label={t("common.deliveryFee")} value={money(deliveryFee)} className="text-xs" />}
        <div className="flex items-baseline justify-between pt-1">
          <span className="text-base font-extrabold text-ink">{t("pos.totalDue")}</span>
          <span className="num text-xl font-semibold text-ink">{money(total)}</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-line p-3">
        <Button variant="secondary" size="lg" disabled={!canSubmit} loading={submit.isPending && submit.variables === "send"} onClick={() => submit.mutate("send")}>
          {t("pos.sendToKitchen")}
        </Button>
        <Button
          size="lg"
          disabled={!allowed("finance", "create") || (!canSubmit && !billId)}
          loading={submit.isPending && submit.variables === "pay"}
          onClick={() => (store.lines.length ? submit.mutate("pay") : billId && onCheckout(billId))}
        >
          {t("pos.pay", { amount: money(payTotal) })}
        </Button>
      </div>

      <Dialog open={noteOpen} onOpenChange={setNoteOpen} title={t("pos.orderNote")} size="sm"
        footer={<Button onClick={() => setNoteOpen(false)}>{t("common.save")}</Button>}>
        <Textarea value={store.note} maxLength={500} onChange={(e) => store.patch({ note: e.target.value })} autoFocus />
      </Dialog>
      <Dialog open={discountOpen} onOpenChange={setDiscountOpen} title={t("pos.applyDiscount")} size="sm"
        footer={<Button onClick={() => setDiscountOpen(false)}>{t("common.apply")}</Button>}>
        <div className="grid grid-cols-4 gap-2">
          {[0, 5, 10, 15, 20, 25, 50, 100].map((p) => (
            <Button key={p} variant={store.discountPercent === p ? "primary" : "secondary"} onClick={() => store.patch({ discountPercent: p })}>
              {p}%
            </Button>
          ))}
        </div>
      </Dialog>
    </div>
  );
}

function HeldAndApprovals() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const allowed = useCan();
  const store = usePosStore();
  const held = useQuery({ queryKey: ["pos", "held"], queryFn: () => api.get<Page<OrderSummary>>("/orders/", { status: "draft", page_size: 30 }) });
  const pending = useQuery({
    queryKey: ["pos", "pending"],
    queryFn: () => api.get<Page<OrderSummary>>("/orders/", { status: "pending_approval", page_size: 30 }),
    enabled: allowed("qr_ordering", "update"),
  });
  const approve = useMutation({
    mutationFn: (id: number) => api.post(`/orders/${id}/approve/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pos"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const resume = async (o: OrderSummary) => {
    try {
      const d = await api.get<OrderDetail>(`/orders/${o.id}/`);
      store.reset();
      store.patch({
        orderType: d.order_type, tableId: d.table, tableNumber: d.table_number, customerName: d.customer_name,
        customerPhone: d.customer_phone, note: d.note, discountPercent: Number(d.discount_percent),
        draftOrderId: d.id, draftOrderNumber: d.number,
        lines: d.items.map((i) => ({
          key: String(i.id), productId: i.product, name: i.product_name, variantId: i.variant, variantName: i.variant_name,
          addonIds: i.addons.map((a) => a.id), addonNames: i.addons.map((a) => a.name),
          unitPrice: Number(i.unit_price) + Number(i.addons_total), quantity: i.quantity, note: i.note, station: i.station,
        })),
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const pendingCount = pending.data?.count ?? 0;
  return (
    <>
      <DropdownMenu>
        <DropdownTrigger asChild>
          <Button variant="secondary" size="sm" className="relative">
            <ClipboardList /> {t("pos.heldOrders")}
            {(held.data?.count ?? 0) > 0 && <span className="num rounded bg-canvas px-1 text-[10px]">{held.data?.count}</span>}
          </Button>
        </DropdownTrigger>
        <DropdownContent className="w-72">
          <DropdownLabel>{t("pos.heldOrders")}</DropdownLabel>
          {held.data?.results.length ? held.data.results.map((o) => (
            <button key={o.id} onClick={() => resume(o)} className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm hover:bg-canvas">
              <span><span className="num font-semibold">{orderNo(o.number)}</span> <span className="text-xs text-muted">{o.table_number ? t("orders.tableN", { n: o.table_number }) : o.customer_name}</span></span>
              <span className="text-xs font-semibold text-brand-800">{t("pos.resume")}</span>
            </button>
          )) : <p className="px-2.5 py-3 text-sm text-muted">{t("common.none")}</p>}
        </DropdownContent>
      </DropdownMenu>
      {allowed("qr_ordering", "update") && (
        <DropdownMenu>
          <DropdownTrigger asChild>
            <Button variant={pendingCount ? "accent" : "secondary"} size="sm">
              <BellRing /> QR{pendingCount ? <span className="num">{pendingCount}</span> : null}
            </Button>
          </DropdownTrigger>
          <DropdownContent className="w-80">
            <DropdownLabel>{t("pos.approveQr")}</DropdownLabel>
            {pending.data?.results.length ? pending.data.results.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm">
                <div className="min-w-0">
                  <p><span className="num font-semibold">{orderNo(o.number)}</span> · {o.table_number ? t("orders.tableN", { n: o.table_number }) : t(`source.${o.source}`)}</p>
                  <p className="truncate text-xs text-muted">{o.items_summary}</p>
                </div>
                <Button size="xs" loading={approve.isPending && approve.variables === o.id} onClick={() => approve.mutate(o.id)}>{t("orders.approve")}</Button>
              </div>
            )) : <p className="px-2.5 py-3 text-sm text-muted">{t("common.none")}</p>}
          </DropdownContent>
        </DropdownMenu>
      )}
    </>
  );
}

export default function PosPage() {
  const { t } = useTranslation();
  const restaurant = useAuthStore((s) => s.session?.restaurant);
  const menu = useMenu();
  const store = usePosStore();
  const shift = useCurrentShift();
  const [category, setCategory] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [custom, setCustom] = useState<{ product: MenuProduct; sel: ProductSelection } | null>(null);
  const [floorOpen, setFloorOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [checkoutBill, setCheckoutBill] = useState<number | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const live = useStaffLiveUpdates([["pos"], ["tables"]]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const products = useMemo(() => {
    const all = menu.data?.products ?? [];
    const q = search.trim().toLowerCase();
    return all.filter((p) => (category === "all" || p.category === category) &&
      (!q || p.name.toLowerCase().includes(q) || p.shortcut_code === q || p.shortcut_code.toLowerCase().startsWith(q)));
  }, [menu.data, category, search]);

  const addProduct = (p: MenuProduct, sel?: ProductSelection) => {
    const s = sel ?? defaultSelection(p);
    store.add({
      productId: p.id, name: p.name, variantId: s.variantId, variantName: s.variantName, addonIds: s.addonIds,
      addonNames: s.addonNames, unitPrice: s.unitPrice, note: s.note, station: p.station, quantity: s.quantity,
    });
  };
  const onProduct = (p: MenuProduct) => (needsOptions(p) ? setCustom({ product: p, sel: defaultSelection(p) }) : addProduct(p));

  const setType = (type: OrderType) => {
    store.setType(type);
    if (type === "dine_in" && !store.tableId) setFloorOpen(true);
  };

  const s = shift.data;
  const cartCount = store.lines.reduce((n, l) => n + l.quantity, 0);

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 sm:gap-3 sm:px-4">
        <Link to="/admin" className="flex items-center gap-2.5" aria-label={t("nav.dashboard")}>
          <span className="flex size-8 items-center justify-center rounded-md bg-brand-900 text-white"><UtensilsCrossed className="size-4" /></span>
          <span className="hidden leading-tight sm:block">
            <span className="block text-[13px] font-extrabold text-ink">{restaurant?.name} · {t("nav.pos")} #1</span>
            <span className="num block text-[11px] text-muted">
              {s ? t("pos.shiftInfo", { n: s.number, time: time(s.opened_at) }) : t("pos.shiftClosed")}
            </span>
          </span>
        </Link>
        <Segmented value={store.orderType} onChange={setType} aria-label={t("common.type")}
          options={[{ value: "dine_in", label: t("pos.dineIn") }, { value: "takeaway", label: t("pos.takeaway") }, { value: "delivery", label: t("pos.delivery") }]} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className={cn("size-2 rounded-full", live === "open" ? "bg-ok-600" : "bg-warn-600")} title={live === "open" ? t("common.liveSync") : t("common.reconnecting")} />
          <HeldAndApprovals />
          <Button variant="secondary" size="sm" onClick={() => setFloorOpen(true)}><Map /> {t("pos.floorPlan")}</Button>
          <Button variant={s ? "secondary" : "accent"} size="sm" onClick={() => setShiftOpen(true)}><Banknote /> {t("pos.shiftCash")}</Button>
          <LanguageSwitch scope="staff" className="hidden md:inline-flex" />
          <Button variant="ghost" size="icon" asChild><Link to="/admin" aria-label={t("common.back")}><ArrowLeft /></Link></Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="scrollbar-thin hidden w-48 shrink-0 space-y-1 overflow-y-auto border-r border-line bg-surface p-2.5 md:block" aria-label={t("menu.categories")}>
          {[{ id: "all" as const, name: t("pos.allDishes"), icon: "grid" }, ...(menu.data?.categories ?? [])].map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-[13px] font-semibold transition-colors",
                category === c.id ? "bg-brand-900 text-white" : "text-ink-2 hover:bg-canvas",
              )}
            >
              {c.id === "all" ? <LayoutGrid className="size-4" /> : <CategoryIcon name={c.icon} />}
              <span className="truncate">{c.name}</span>
            </button>
          ))}
        </nav>

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="space-y-2 p-3 sm:p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <Input
                ref={searchRef}
                className="h-11 pl-9 text-sm"
                placeholder={t("pos.searchPlaceholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const exact = menu.data?.products.find((p) => p.shortcut_code && p.shortcut_code === search.trim());
                    const target = exact ?? (products.length === 1 ? products[0] : undefined);
                    if (target?.is_available) { onProduct(target); setSearch(""); }
                  }
                }}
              />
            </div>
            <div className="scrollbar-thin flex gap-1.5 overflow-x-auto md:hidden">
              {[{ id: "all" as const, name: t("pos.allDishes") }, ...(menu.data?.categories ?? [])].map((c) => (
                <button key={c.id} onClick={() => setCategory(c.id)}
                  className={cn("shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold", category === c.id ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface")}>
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          <div className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-24 sm:px-4 lg:pb-4">
            {menu.error ? (
              <ErrorState error={menu.error} onRetry={() => menu.refetch()} />
            ) : menu.isLoading ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                {Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="aspect-[4/5]" />)}
              </div>
            ) : products.length === 0 ? (
              <EmptyState title={t("common.noResults")} />
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                {products.map((p) => <ProductCard key={p.id} p={p} onAdd={() => onProduct(p)} />)}
              </div>
            )}
          </div>
        </section>

        <aside className="hidden w-[380px] shrink-0 border-l border-line bg-surface lg:block">
          <OrderPanel onCheckout={setCheckoutBill} />
        </aside>
      </div>

      <div className="fixed inset-x-3 bottom-3 lg:hidden">
        <Button size="xl" className="w-full justify-between shadow-pop" onClick={() => setCartOpen(true)}>
          <span className="flex items-center gap-2"><Receipt /> {t("pos.currentOrder")}</span>
          <Badge tone="neutral" className="num">{cartCount}</Badge>
        </Button>
      </div>
      <Drawer open={cartOpen} onOpenChange={setCartOpen} title={t("pos.currentOrder")} className="[&>div:nth-child(2)]:p-0">
        <OrderPanel onCheckout={(b) => { setCartOpen(false); setCheckoutBill(b); }} />
      </Drawer>

      <Dialog open={!!custom} onOpenChange={(v) => !v && setCustom(null)} title={custom?.product.name ?? ""} description={custom?.product.description} size="sm"
        footer={<Button size="lg" className="w-full" onClick={() => { if (custom) addProduct(custom.product, custom.sel); setCustom(null); }}>{t("pos.addToOrder")}</Button>}>
        {custom && <ProductOptions product={custom.product} value={custom.sel} onChange={(sel) => setCustom({ ...custom, sel })} />}
      </Dialog>
      <FloorPlanDialog open={floorOpen} onOpenChange={setFloorOpen} selectedId={store.tableId} onSelect={(tb) => store.setTable(tb.id, tb.number)} />
      <ShiftDialog open={shiftOpen} onOpenChange={setShiftOpen} />
      <CheckoutDialog billId={checkoutBill} open={checkoutBill !== null} onOpenChange={(v) => !v && setCheckoutBill(null)} />
    </div>
  );
}
