import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChefHat, Expand, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LanguageSwitch } from "@/components/ui/misc";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { api, errorMessage } from "@/lib/api";
import { orderNo, time } from "@/lib/format";
import { useStaffLiveUpdates } from "@/lib/realtime";
import type { KitchenCard, OrderStatus, Station } from "@/lib/types";
import { clockSince, cn, minutesSince } from "@/lib/utils";
import { useCan } from "@/stores/auth";

const COLUMNS: { status: OrderStatus; dot: string; bg: string }[] = [
  { status: "new", dot: "bg-info-600", bg: "bg-[#eef3fb]" },
  { status: "confirmed", dot: "bg-brand-900", bg: "bg-[#f1f4f4]" },
  { status: "preparing", dot: "bg-accent-600", bg: "bg-[#fbf3ee]" },
  { status: "ready", dot: "bg-ok-600", bg: "bg-[#eef7f0]" },
];
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = { new: "confirmed", confirmed: "preparing", preparing: "ready", ready: "completed" };
const STATIONS: (Station | "all")[] = ["all", "main", "grill", "bar", "dessert"];

function useClock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g);
    g.connect(ctx.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch {
    /* audio unavailable */
  }
}

function TicketCard({ card, station, now, onAdvance, pending, canUpdate }: {
  card: KitchenCard; station: Station | "all"; now: number; onAdvance: (to: OrderStatus) => void; pending: boolean; canUpdate: boolean;
}) {
  const { t } = useTranslation();
  const elapsed = minutesSince(card.created_at, now);
  const late = elapsed >= 20;
  const next = NEXT[card.status];
  const label: Partial<Record<OrderStatus, string>> = {
    new: t("kds.acceptOrder"), confirmed: t("kds.startPreparing"), preparing: t("kds.markReady"), ready: t("kds.completeBump"),
  };
  const sourceTone = card.source === "qr" ? "info" : card.order_type === "delivery" ? "warn" : card.order_type === "takeaway" ? "ok" : "info";
  const sourceLabel = card.source === "qr" ? t("source.qr") : t(`orderType.${card.order_type}`);
  const notes = card.items.filter((i) => i.note).map((i) => i.note);
  if (card.note) notes.unshift(card.note);

  return (
    <article
      className={cn(
        "rounded-lg border bg-surface p-3 shadow-card",
        card.status === "preparing" ? "border-accent-600/60" : card.status === "ready" ? "border-ok-600/60" : "border-line",
        card.is_priority && "ring-1 ring-accent-600",
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="num text-[13px] font-semibold text-ink">{orderNo(card.number)}</span>
          <Badge tone={sourceTone}>{sourceLabel}</Badge>
          {card.is_priority && <Badge tone="accent">{t("kds.priority")}</Badge>}
        </div>
        {card.status === "ready" ? (
          <span className="text-xs font-semibold text-ok-600">{t("status.ready")}</span>
        ) : (
          <span className={cn("num text-[13px] font-semibold", late ? "text-danger-600" : elapsed >= 10 ? "text-accent-600" : "text-ink-2")}>
            {clockSince(card.created_at, now)}
          </span>
        )}
      </header>
      <p className="mt-1.5 text-xs font-semibold text-ink-2">
        {card.table
          ? `${t("orders.tableN", { n: card.table })} · ${card.source === "qr" ? t("kds.guestSelfOrder") : card.waiter ? t("kds.waiter", { name: card.waiter }) : ""}`
          : card.order_type === "delivery"
            ? `${t("kds.courierLabel", { name: card.courier ?? t("pos.unassigned") })}${card.is_priority ? ` · ${t("kds.priority")}` : ""}`
            : t("kds.pickupLabel", { name: card.customer_name || t("orders.walkIn"), time: card.pickup_time ? time(card.pickup_time) : "—" })}
      </p>
      <ul className="mt-2.5 space-y-1.5">
        {card.items.map((i) => (
          <li key={i.id} className="flex items-start justify-between gap-2 text-[13px]">
            <span className="min-w-0">
              <span className="num font-semibold text-ink">{i.quantity}×</span>{" "}
              <span className="font-semibold text-ink">{i.name}</span>
              {(i.variant || i.addons.length > 0) && (
                <span className="block text-[11px] text-muted">{[i.variant, ...i.addons].filter(Boolean).join(" · ")}</span>
              )}
            </span>
            {station === "all" && <span className="shrink-0 text-[11px] text-muted">{t(`station.${i.station}`)}</span>}
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <p className="mt-2.5 rounded-md bg-accent-50 px-2 py-1.5 text-[11px] font-semibold text-accent-700">
          {t("kds.noteLabel", { note: notes.join("; ") })}
        </p>
      )}
      {next && canUpdate && (
        <Button
          className="mt-3 w-full"
          size="lg"
          variant={card.status === "preparing" ? "success" : card.status === "ready" ? "secondary" : "primary"}
          loading={pending}
          onClick={() => onAdvance(next)}
        >
          {label[card.status]}
        </Button>
      )}
    </article>
  );
}

export default function KdsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const allowed = useCan();
  const now = useClock();
  const [station, setStation] = useState<Station | "all">(() => (localStorage.getItem("rms-kds-station") as Station) || "all");
  const [sound, setSound] = useState(true);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const board = useQuery({
    queryKey: ["kds", station],
    queryFn: () => api.get<{ orders: KitchenCard[] }>("/kitchen/board/", { station: station === "all" ? undefined : station }),
    refetchInterval: 30_000,
  });
  const counts = useQuery({
    queryKey: ["kds", "all"],
    queryFn: () => api.get<{ orders: KitchenCard[] }>("/kitchen/board/"),
    enabled: station !== "all",
    refetchInterval: 30_000,
  });
  const live = useStaffLiveUpdates([["kds"]], (e) => {
    if (e.event === "order.created" && soundRef.current) beep();
  });

  const advance = useMutation({
    mutationFn: ({ id, to }: { id: number; to: OrderStatus }) =>
      api.post(`/kitchen/orders/${id}/advance/`, { status: to, station: station === "all" ? null : station }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["kds"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const setStationPersist = (s: Station | "all") => {
    setStation(s);
    localStorage.setItem("rms-kds-station", s);
  };
  const cards = board.data?.orders ?? [];
  const totalAll = (station === "all" ? board.data : counts.data)?.orders.length ?? 0;

  return (
    <div className="flex h-dvh flex-col bg-[#f7f8f9]">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-md bg-brand-900 text-white"><ChefHat className="size-4" /></span>
          <h1 className="text-[15px] font-extrabold text-ink">{t("kds.title")}</h1>
        </div>
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {STATIONS.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={station === s}
              onClick={() => setStationPersist(s)}
              className={cn(
                "rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors",
                station === s ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface text-ink-2 hover:bg-canvas",
              )}
            >
              {s === "all" ? `${t("station.all")} (${totalAll})` : s === "main" ? t("station.mainKitchen") : t(`station.${s}`)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
            live === "open" ? "bg-ok-50 text-ok-600" : "bg-warn-50 text-warn-600")}>
            <span className={cn("size-1.5 rounded-full", live === "open" ? "bg-ok-600" : "bg-warn-600")} />
            {live === "open" ? t("common.liveSync") : t("common.reconnecting")}
          </span>
          <span className="num text-sm font-semibold text-ink">{time(new Date(now).toISOString())}</span>
          <Button variant="ghost" size="icon" onClick={() => setSound(!sound)} aria-label={t("kds.sound")}>{sound ? <Volume2 /> : <VolumeX />}</Button>
          <Button variant="ghost" size="icon" onClick={() => document.documentElement.requestFullscreen?.()} aria-label={t("kds.fullscreen")}><Expand /></Button>
          <LanguageSwitch scope="staff" className="hidden sm:inline-flex" />
          <Button variant="ghost" size="icon" asChild><Link to="/admin" aria-label={t("common.back")}><ArrowLeft /></Link></Button>
        </div>
      </header>
      {board.error ? (
        <ErrorState error={board.error} onRetry={() => board.refetch()} />
      ) : board.isLoading ? (
        <LoadingState />
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-x-auto p-3 sm:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const list = cards.filter((c) => c.status === col.status);
            return (
              <section key={col.status} className={cn("flex min-h-0 flex-col rounded-xl border border-line", col.bg)} aria-label={t(`status.${col.status}`)}>
                <h2 className="flex items-center justify-between px-3 py-2.5">
                  <span className="flex items-center gap-2 text-sm font-extrabold text-ink">
                    <span className={cn("size-2 rounded-full", col.dot)} />
                    {t(`status.${col.status}`)}
                  </span>
                  <span className="num rounded-md bg-surface px-2 py-0.5 text-xs font-semibold text-ink-2">{list.length}</span>
                </h2>
                <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto px-3 pb-3">
                  {list.length === 0 ? (
                    <p className="py-8 text-center text-xs text-muted">{t("kds.empty")}</p>
                  ) : (
                    list.map((c) => (
                      <TicketCard key={c.id} card={c} station={station} now={now} canUpdate={allowed("kitchen", "update")}
                        pending={advance.isPending && advance.variables?.id === c.id}
                        onAdvance={(to) => advance.mutate({ id: c.id, to })} />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </main>
      )}
    </div>
  );
}
