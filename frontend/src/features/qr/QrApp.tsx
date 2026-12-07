import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCircle2, ClipboardList, Hand, Minus, Plus, QrCode, Receipt, Search, UtensilsCrossed } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ProductOptions, defaultSelection, needsOptions, type ProductSelection } from "@/components/menu/ProductOptions";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { DishImage, KeyValue, LanguageSwitch } from "@/components/ui/misc";
import { EmptyState, LoadingState, Skeleton } from "@/components/ui/states";
import { setLanguage, storedLanguage } from "@/i18n";
import { ApiError, api, errorMessage } from "@/lib/api";
import { configureMoney, configureOrderPrefix, money, orderNo, time } from "@/lib/format";
import { useSocket } from "@/lib/realtime";
import type { MenuPayload, MenuProduct } from "@/lib/types";
import { cn, uid } from "@/lib/utils";

interface QrInfo {
  name: string; logo: string | null; currency: string; currency_decimals: number; languages: string[];
  service_charge_rate: string; table: { number: string; area: string }; qr_auto_accept: boolean; order_prefix: string;
}
interface GuestOrder {
  public_id: string; number: number; status: string; total: string; created_at: string; mine?: boolean;
  items: { name: string; variant: string; addons: string[]; quantity: number; line_total: string; note: string }[];
}
interface GuestBill {
  table: string; orders: GuestOrder[]; subtotal: string; discount_amount: string; service_charge_amount: string;
  tax_amount: string; total: string; paid_amount: string; balance_due: string; status: string; my_total: string;
  payments: { method: string; amount: string }[];
}
interface Line extends ProductSelection { key: string; productId: number; name: string }

interface GuestCartState {
  carts: Record<string, Line[]>;
  add: (token: string, line: Omit<Line, "key">) => void;
  setQty: (token: string, key: string, qty: number) => void;
  clear: (token: string) => void;
}
const useGuestCart = create<GuestCartState>()(
  persist(
    (set) => ({
      carts: {},
      add: (token, line) => set((s) => ({ carts: { ...s.carts, [token]: [...(s.carts[token] ?? []), { ...line, key: uid() }] } })),
      setQty: (token, key, qty) =>
        set((s) => ({
          carts: { ...s.carts, [token]: (s.carts[token] ?? []).flatMap((l) => (l.key !== key ? [l] : qty > 0 ? [{ ...l, quantity: qty }] : [])) },
        })),
      clear: (token) => set((s) => ({ carts: { ...s.carts, [token]: [] } })),
    }),
    { name: "rms-guest-cart" },
  ),
);

const guestKey = (token: string) => `rms-guest-${token}`;

function useGuestSession(token: string) {
  const [guestToken, setGuestToken] = useState<string | null>(() => localStorage.getItem(guestKey(token)));
  const [error, setError] = useState<ApiError | null>(null);
  const join = useCallback(async (existing: string | null) => {
    try {
      const r = await api.post<{ guest_token: string }>(`/public/qr/${token}/join/`, {}, {
        auth: false, headers: existing ? { "X-Guest-Token": existing } : {},
      });
      localStorage.setItem(guestKey(token), r.guest_token);
      setGuestToken(r.guest_token);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, { code: "network", message: String(e), details: {} }));
    }
  }, [token]);
  useEffect(() => {
    void join(localStorage.getItem(guestKey(token)));
  }, [join, token]);
  return { guestToken, error, rejoin: () => join(null) };
}

function guestGet<T>(token: string, guestToken: string, path: string) {
  return api.get<T>(`/public/qr/${token}/${path}`, undefined, { auth: false, headers: { "X-Guest-Token": guestToken } });
}

export default function QrApp() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { guestToken, error: joinError, rejoin } = useGuestSession(token);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<number | "popular">("popular");
  const [picked, setPicked] = useState<{ product: MenuProduct; sel: ProductSelection } | null>(null);
  const [sheet, setSheet] = useState<null | "cart" | "bill" | "placed">(null);
  const [orderNote, setOrderNote] = useState("");
  const [submitKey, setSubmitKey] = useState(uid());
  const cart = useGuestCart((s) => s.carts[token] ?? []);
  const { add, setQty, clear } = useGuestCart();

  useEffect(() => setLanguage("guest", storedLanguage("guest")), []);

  const info = useQuery({
    queryKey: ["qr", token, "info", i18n.language],
    queryFn: () => api.get<QrInfo>(`/public/qr/${token}/`, { lang: i18n.language }, { auth: false }),
    retry: false,
  });
  useEffect(() => {
    if (info.data) {
      configureMoney(info.data.currency, info.data.currency_decimals);
      configureOrderPrefix(info.data.order_prefix);
    }
  }, [info.data]);
  const menu = useQuery({
    queryKey: ["qr", token, "menu", i18n.language],
    queryFn: () => api.get<MenuPayload>(`/public/qr/${token}/menu/`, { lang: i18n.language }, { auth: false }),
    enabled: info.isSuccess,
  });
  const orders = useQuery({
    queryKey: ["qr", token, "orders", guestToken],
    queryFn: () => guestGet<GuestOrder[]>(token, guestToken!, "orders/"),
    enabled: !!guestToken,
    refetchInterval: 45_000,
  });
  const bill = useQuery({
    queryKey: ["qr", token, "bill", guestToken],
    queryFn: () => guestGet<GuestBill>(token, guestToken!, "bill/"),
    enabled: !!guestToken && sheet === "bill",
  });
  useEffect(() => {
    const err = orders.error ?? bill.error;
    if (err instanceof ApiError && ["session_closed", "invalid_guest_token", "session_mismatch"].includes(err.code)) {
      toast.info(t("guest.sessionEnded"));
      void rejoin();
    }
  }, [orders.error, bill.error, rejoin, t]);

  useSocket(guestToken ? `/ws/qr/${token}/?guest=${encodeURIComponent(guestToken)}` : null, () => {
    qc.invalidateQueries({ queryKey: ["qr", token, "orders"] });
    qc.invalidateQueries({ queryKey: ["qr", token, "bill"] });
  });

  const place = useMutation({
    mutationFn: () =>
      api.post<GuestOrder>(`/public/qr/${token}/orders/`, {
        items: cart.map((l) => ({ product_id: l.productId, variant_id: l.variantId, addon_ids: l.addonIds, quantity: l.quantity, note: l.note })),
        note: orderNote,
      }, { auth: false, headers: { "X-Guest-Token": guestToken! }, idempotencyKey: submitKey }),
    onSuccess: () => {
      clear(token);
      setOrderNote("");
      setSubmitKey(uid());
      setSheet("placed");
      qc.invalidateQueries({ queryKey: ["qr", token, "orders"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const call = useMutation({
    mutationFn: (reason: "waiter" | "bill") =>
      api.post(`/public/qr/${token}/call/`, { reason }, { auth: false, headers: { "X-Guest-Token": guestToken! } }),
    onSuccess: (_d, reason) => toast.success(reason === "bill" ? t("guest.billRequested") : t("guest.waiterCalled")),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const products = useMemo(() => {
    const list = menu.data?.products ?? [];
    const q = query.trim().toLowerCase();
    if (q) return list.filter((p) => p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q));
    if (category === "popular") {
      const featured = list.filter((p) => p.is_featured);
      return featured.length ? featured : list.slice(0, 8);
    }
    return list.filter((p) => p.category === category);
  }, [menu.data, query, category]);

  const cartTotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);
  const latestMine = [...(orders.data ?? [])].reverse().find((o) => o.mine && !["completed", "cancelled"].includes(o.status));

  const onAdd = (p: MenuProduct) => {
    if (needsOptions(p)) return setPicked({ product: p, sel: defaultSelection(p) });
    const sel = defaultSelection(p);
    add(token, { ...sel, productId: p.id, name: p.name });
    toast.success(p.name, { duration: 1200 });
  };

  if (info.error || (joinError && joinError.code === "invalid_qr")) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-8 text-center">
        <QrCode className="size-10 text-muted" />
        <p className="mt-4 text-base font-bold text-ink">{t("guest.invalidQr")}</p>
        <div className="mt-6"><LanguageSwitch scope="guest" /></div>
      </div>
    );
  }
  if (info.isLoading) return <LoadingState className="min-h-dvh" />;
  const r = info.data!;

  return (
    <div className="mx-auto min-h-dvh max-w-md bg-canvas pb-28">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 px-4 pt-3 pb-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-900 text-white">
            {r.logo ? <img src={r.logo} alt="" className="size-9 object-cover" /> : <UtensilsCrossed className="size-4" />}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[15px] font-extrabold text-ink">{r.name}</p>
            <p className="flex items-center gap-1.5 text-[11px] text-muted">
              <Badge tone="brand" className="px-1 py-0">{t("orders.tableN", { n: r.table.number })}</Badge>
              {t("guest.noLogin")}
            </p>
          </div>
          <LanguageSwitch scope="guest" available={r.languages} />
        </div>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("guest.searchPlaceholder")}
            className="h-10 w-full rounded-lg border border-line bg-surface pr-3 pl-9 text-sm placeholder:text-muted focus:border-brand-700 focus:outline-none"
          />
        </div>
        <div className="scrollbar-thin -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4">
          {[{ id: "popular" as const, name: t("guest.popular") }, ...(menu.data?.categories ?? [])].map((c) => (
            <button
              key={c.id}
              onClick={() => { setCategory(c.id); setQuery(""); }}
              className={cn(
                "shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                category === c.id ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface text-ink-2",
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      </header>

      <main className="px-4 pt-3">
        {latestMine && (
          <div className="mb-4 flex items-center gap-3 rounded-lg border border-info-600/20 bg-info-50 px-3 py-2.5">
            <ClipboardList className="size-4 shrink-0 text-info-600" />
            <div className="min-w-0 flex-1 text-xs leading-snug">
              <p className="font-bold text-ink">{t("guest.sessionActive", { n: r.table.number })}</p>
              <p className="text-ink-2">{t("guest.orderIsStatus", { number: orderNo(latestMine.number).slice(1), status: t(`guest.steps.${latestMine.status}`) })}</p>
            </div>
            <button className="text-xs font-bold text-ink underline underline-offset-2" onClick={() => setSheet("bill")}>{t("guest.viewBill")}</button>
          </div>
        )}
        <h1 className="mb-3 text-xl font-extrabold text-ink">
          {query ? t("common.search") : category === "popular" ? t("guest.popularDishes") : menu.data?.categories.find((c) => c.id === category)?.name}
        </h1>
        {menu.isLoading ? (
          <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
        ) : products.length === 0 ? (
          <EmptyState title={t("common.noResults")} />
        ) : (
          <ul className="space-y-3">
            {products.map((p) => (
              <li key={p.id} className="flex gap-3 rounded-lg border border-line bg-surface p-2.5 shadow-card">
                <button className="shrink-0" onClick={() => p.is_available && setPicked({ product: p, sel: defaultSelection(p) })} aria-label={p.name}>
                  <DishImage src={p.image} name={p.name} station={p.station} className="size-[88px] rounded-md text-xl" />
                </button>
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[14px] leading-tight font-bold text-ink">{p.name}</p>
                    {p.is_featured && <Badge tone="ok" className="shrink-0">{t("guest.chef")}</Badge>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted">{p.description}</p>
                  <div className="mt-auto flex items-center justify-between pt-2">
                    <span className="num text-[13px] font-semibold text-ink">{money(p.effective_price)}</span>
                    {p.is_available ? (
                      <Button size="xs" onClick={() => onAdd(p)}>{t("guest.add")}</Button>
                    ) : (
                      <Badge tone="neutral">{t("guest.soldOut")}</Badge>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <Button variant="secondary" loading={call.isPending && call.variables === "waiter"} disabled={!guestToken} onClick={() => call.mutate("waiter")}>
            <Hand /> {t("guest.callWaiter")}
          </Button>
          <Button variant="secondary" disabled={!guestToken} onClick={() => setSheet("bill")}>
            <Receipt /> {t("guest.tableBill")}
          </Button>
        </div>
      </main>

      {cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button onClick={() => setSheet("cart")}
            className="flex h-14 w-full items-center justify-between rounded-xl bg-brand-900 px-4 text-white shadow-pop active:bg-brand-950">
            <span className="flex items-center gap-3 text-sm font-bold">
              <span className="num flex size-6 items-center justify-center rounded-full bg-white/15 text-xs">{cartCount}</span>
              {t("guest.viewOrder")}
            </span>
            <span className="num text-sm font-semibold">{money(cartTotal)}</span>
          </button>
        </div>
      )}

      <Drawer side="bottom" open={!!picked} onOpenChange={(v) => !v && setPicked(null)} title={picked?.product.name ?? ""} description={picked?.product.description}
        footer={
          <Button size="xl" className="w-full" onClick={() => {
            if (picked) add(token, { ...picked.sel, productId: picked.product.id, name: picked.product.name });
            setPicked(null);
          }}>
            {t("pos.addToOrder")} · {picked && money(picked.sel.unitPrice * picked.sel.quantity)}
          </Button>
        }>
        {picked && <ProductOptions product={picked.product} value={picked.sel} onChange={(sel) => setPicked({ ...picked, sel })} />}
      </Drawer>

      <Drawer side="bottom" open={sheet === "cart"} onOpenChange={(v) => !v && setSheet(null)} title={t("guest.yourOrder")}
        footer={cart.length ? (
          <div className="space-y-2">
            <KeyValue label={t("common.subtotal")} value={money(cartTotal)} />
            <Button size="xl" className="w-full" loading={place.isPending} disabled={!guestToken} onClick={() => place.mutate()}>
              {t("guest.placeOrder")}
            </Button>
          </div>
        ) : undefined}>
        {cart.length === 0 ? (
          <EmptyState title={t("guest.emptyCart")} />
        ) : (
          <div className="space-y-4">
            <ul className="divide-y divide-line">
              {cart.map((l) => (
                <li key={l.key} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink">{l.name}</p>
                    {(l.variantName || l.addonNames.length > 0 || l.note) && (
                      <p className="text-xs text-muted">{[l.variantName, ...l.addonNames, l.note].filter(Boolean).join(" · ")}</p>
                    )}
                    <p className="num mt-0.5 text-xs text-ink-2">{money(l.unitPrice * l.quantity)}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button className="flex size-8 items-center justify-center rounded-md border border-line" onClick={() => setQty(token, l.key, l.quantity - 1)} aria-label="−"><Minus className="size-3.5" /></button>
                    <span className="num w-6 text-center text-sm font-semibold">{l.quantity}</span>
                    <button className="flex size-8 items-center justify-center rounded-md border border-line" onClick={() => setQty(token, l.key, l.quantity + 1)} aria-label="+"><Plus className="size-3.5" /></button>
                  </div>
                </li>
              ))}
            </ul>
            <Textarea placeholder={t("guest.addNote")} value={orderNote} maxLength={500} onChange={(e) => setOrderNote(e.target.value)} />
            {!r.qr_auto_accept && <p className="text-xs text-muted">{t("guest.awaitingApproval")}</p>}
          </div>
        )}
      </Drawer>

      <Drawer side="bottom" open={sheet === "placed"} onOpenChange={(v) => !v && setSheet(null)} title={t("guest.orderPlaced")}
        footer={<Button size="lg" className="w-full" onClick={() => setSheet("bill")}>{t("guest.track")}</Button>}>
        <div className="flex flex-col items-center py-4 text-center">
          <CheckCircle2 className="size-12 text-ok-600" />
          <p className="mt-3 text-sm text-ink-2">{t("guest.orderPlacedHelp")}</p>
          {!r.qr_auto_accept && <p className="mt-1 text-sm text-muted">{t("guest.awaitingApproval")}</p>}
        </div>
      </Drawer>

      <Drawer side="bottom" open={sheet === "bill"} onOpenChange={(v) => !v && setSheet(null)} title={t("guest.tableBill")}
        description={t("orders.tableN", { n: r.table.number })}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => call.mutate("waiter")}><BellRing /> {t("guest.callWaiter")}</Button>
            <Button onClick={() => call.mutate("bill")}><Receipt /> {t("guest.requestBill")}</Button>
          </div>
        }>
        {bill.isLoading || !bill.data ? (
          <LoadingState />
        ) : bill.data.orders.length === 0 ? (
          <EmptyState title={t("guest.emptyCart")} />
        ) : (
          <div className="space-y-4">
            {bill.data.orders.map((o) => (
              <section key={o.public_id} className={cn("rounded-lg border p-3", o.mine ? "border-brand-700/40 bg-brand-50/40" : "border-line")}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    {orderNo(o.number)} · <span className="text-muted">{o.mine ? t("guest.mine") : t("guest.otherGuest")} · {time(o.created_at)}</span>
                  </span>
                  <StatusBadge status={o.status} />
                </div>
                <ul className="space-y-1">
                  {o.items.map((i, idx) => (
                    <li key={idx} className="flex justify-between gap-3 text-[13px]">
                      <span>{i.quantity}× {i.name}{i.variant && <span className="text-muted"> · {i.variant}</span>}</span>
                      <span className="num">{money(i.line_total)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <div className="space-y-1.5 rounded-lg bg-canvas p-3">
              <KeyValue label={t("common.subtotal")} value={money(bill.data.subtotal)} />
              {Number(bill.data.discount_amount) > 0 && <KeyValue label={t("common.discount")} value={`−${money(bill.data.discount_amount)}`} />}
              {Number(bill.data.service_charge_amount) > 0 && <KeyValue label={t("common.serviceCharge", { rate: Number(r.service_charge_rate) })} value={money(bill.data.service_charge_amount)} />}
              <KeyValue label={t("guest.tableTotal")} value={money(bill.data.total)} strong className="border-t border-line pt-1.5" />
              <KeyValue label={t("common.paid")} value={money(bill.data.paid_amount)} />
              <KeyValue label={t("common.balanceDue")} value={money(bill.data.balance_due)} strong />
              <KeyValue label={t("guest.myShare")} value={money(bill.data.my_total)} className="text-xs text-muted" />
            </div>
            <p className="text-center text-xs text-muted">{t("guest.paymentsAtTable")}</p>
          </div>
        )}
      </Drawer>
    </div>
  );
}
