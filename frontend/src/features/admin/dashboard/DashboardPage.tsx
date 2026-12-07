import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, ChangeBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DishImage, PageHeader, StatCard } from "@/components/ui/misc";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { api } from "@/lib/api";
import { compactMoney, longDate, money, qty, orderNo } from "@/lib/format";
import { todayISO } from "@/lib/utils";
import { can, useAuthStore } from "@/stores/auth";

interface Dashboard {
  revenue: string; revenue_change: number | null; orders: number; orders_change: number | null;
  average_order_value: string; aov_change: number | null; active_tables: number; total_tables: number;
  pending_kitchen: number; delivery_orders: number; active_deliveries: number;
  hourly: { hour: number; dine_in: string; off_premise: string }[];
  recent_orders: { id: number; number: number; order_type: string; source: string; status: string;
    table: string | null; customer_name: string; items_summary: string; total: string; created_at: string }[];
  best_sellers: { product_id: number; name: string; quantity: number; revenue: string; image: string | null; station: string }[];
  low_stock: { ingredient: string; warehouse: string; quantity: string; unit: string; threshold: string }[];
  low_stock_critical: number;
}

const BRAND = "#0e3b3d";
const ACCENT = "#b5400f";

function HourlyChart({ data }: { data: Dashboard["hourly"] }) {
  const { t } = useTranslation();
  const hours = Array.from({ length: 13 }, (_, i) => i + 10);
  const rows = hours.map((h) => {
    const r = data.find((d) => d.hour === h);
    return { label: `${String(h).padStart(2, "0")}:00`, dine: Number(r?.dine_in ?? 0), off: Number(r?.off_premise ?? 0) };
  });
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={rows} margin={{ top: 8, right: 4, left: -12, bottom: 0 }} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke="#e3e6e8" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fontFamily: "IBM Plex Mono", fill: "#6b7478" }} interval={1} />
        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fontFamily: "IBM Plex Mono", fill: "#6b7478" }} tickFormatter={(v) => compactMoney(v)} />
        <Tooltip
          cursor={{ fill: "#f4f5f6" }}
          formatter={(v, name) => [money(Number(v)), name === "dine" ? t("dashboard.dineInQr") : t("dashboard.deliveryTakeaway")]}
          contentStyle={{ borderRadius: 8, border: "1px solid #e3e6e8", fontSize: 12 }}
        />
        <Bar dataKey="dine" stackId="a" fill={BRAND} />
        <Bar dataKey="off" stackId="a" fill={ACCENT} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = useAuthStore((s) => s.session);
  const [date, setDate] = useState(todayISO());
  const q = useQuery({
    queryKey: ["dashboard", date],
    queryFn: () => api.get<Dashboard>("/reports/dashboard/", { date }),
    refetchInterval: 60_000,
  });
  const d = q.data;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        breadcrumb={[session?.restaurant?.name, t("nav.dashboard")]}
        title={t("dashboard.title")}
        actions={
          <>
            <label className="relative inline-flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink-2">
              <CalendarDays className="size-3.5" />
              {date === todayISO() ? `${t("common.today")} · ` : ""}
              {longDate(new Date(date))}
              <input type="date" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)}
                className="absolute inset-0 cursor-pointer opacity-0" aria-label={t("common.date")} />
            </label>
            {can(session, "pos", "create") && (
              <Button onClick={() => navigate("/pos")}>
                <Plus /> {t("dashboard.newPosOrder")}
              </Button>
            )}
          </>
        }
      />

      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {!d ? (
              Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[86px]" />)
            ) : (
              <>
                <StatCard label={t("dashboard.todaysRevenue")} value={money(d.revenue)} badge={<ChangeBadge value={d.revenue_change} />} />
                <StatCard label={t("dashboard.totalOrders")} value={d.orders} badge={<ChangeBadge value={d.orders_change} />} />
                <StatCard label={t("dashboard.avgOrderValue")} value={money(d.average_order_value)} badge={<ChangeBadge value={d.aov_change} />} />
                <StatCard
                  label={t("dashboard.activeTables")}
                  value={`${d.active_tables} / ${d.total_tables}`}
                  badge={d.total_tables ? <Badge tone="info" className="num">{Math.round((d.active_tables / d.total_tables) * 100)}%</Badge> : null}
                />
                <StatCard label={t("dashboard.pendingKitchen")} value={d.pending_kitchen}
                  badge={d.pending_kitchen > 0 ? <Badge tone="warn">{t("dashboard.live")}</Badge> : null} />
                <StatCard label={t("dashboard.deliveryOrders")} value={d.delivery_orders} />
              </>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title={t("dashboard.hourlyTitle")}
                subtitle={t("dashboard.hourlySubtitle")}
                actions={
                  <div className="flex items-center gap-3 text-[11px] font-semibold text-ink-2">
                    <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand-900" />{t("dashboard.dineInQr")}</span>
                    <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-accent-600" />{t("dashboard.deliveryTakeaway")}</span>
                  </div>
                }
              />
              <CardBody>{d ? <HourlyChart data={d.hourly} /> : <Skeleton className="h-60" />}</CardBody>
            </Card>

            <Card>
              <CardHeader
                title={t("dashboard.lowStock")}
                actions={d && d.low_stock_critical > 0 ? <Badge tone="danger">{t("dashboard.critical", { count: d.low_stock_critical })}</Badge> : null}
              />
              <CardBody className="pb-4">
                {!d ? (
                  <Skeleton className="h-40" />
                ) : d.low_stock.length === 0 ? (
                  <EmptyState title={t("dashboard.allStocked")} className="py-8" />
                ) : (
                  <ul className="divide-y divide-line">
                    {d.low_stock.map((s) => (
                      <li key={s.ingredient + s.warehouse} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-ink">{s.ingredient}</p>
                          <p className="text-[11px] text-muted">{s.warehouse} · {t("dashboard.minLabel", { value: `${qty(s.threshold)} ${s.unit}` })}</p>
                        </div>
                        <span className="num shrink-0 text-[13px] font-semibold text-accent-600">{qty(s.quantity)} {s.unit}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {can(session, "suppliers", "create") && (
                  <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => navigate("/admin/inventory?tab=purchases&new=1")}>
                    {t("dashboard.createPurchaseOrder")}
                  </Button>
                )}
              </CardBody>
            </Card>

            <Card className="xl:col-span-2">
              <CardHeader
                title={t("dashboard.recentOrders")}
                actions={<Link to="/admin/orders" className="text-xs font-semibold text-brand-800 hover:underline">{t("common.viewAll")}</Link>}
              />
              <DataTable
                rows={d?.recent_orders}
                isLoading={!d}
                rowKey={(o) => o.id}
                onRowClick={(o) => navigate(`/admin/orders?order=${o.id}`)}
                empty={<EmptyState title={t("orders.noOrders")} />}
                columns={[
                  { key: "n", header: t("orders.order"), cell: (o) => <span className="num font-semibold text-ink">{orderNo(o.number)}</span> },
                  {
                    key: "src", header: t("common.source"),
                    cell: (o) => (
                      <span className="text-ink">
                        {o.source === "qr" ? t("source.qr") : t(`orderType.${o.order_type}`)}
                        {o.table ? ` · ${t("orders.tableN", { n: o.table })}` : o.customer_name ? ` · ${o.customer_name}` : ""}
                      </span>
                    ),
                  },
                  { key: "items", header: t("common.items"), cell: (o) => <span className="line-clamp-1 text-xs">{o.items_summary}</span> },
                  { key: "st", header: t("common.status"), cell: (o) => <StatusBadge status={o.order_type === "delivery" && o.status === "ready" ? "dispatched" : o.status} /> },
                  { key: "total", header: t("common.total"), align: "right", cell: (o) => <span className="num font-semibold text-ink">{money(o.total)}</span> },
                ]}
              />
            </Card>

            <Card>
              <CardHeader title={t("dashboard.bestSelling")} />
              <CardBody>
                {!d ? (
                  <Skeleton className="h-40" />
                ) : d.best_sellers.length === 0 ? (
                  <EmptyState title={t("dashboard.noSalesYet")} className="py-8" />
                ) : (
                  <ul className="space-y-3">
                    {d.best_sellers.map((b) => (
                      <li key={b.product_id} className="flex items-center gap-3">
                        <DishImage src={b.image ? `/media/${b.image}` : null} name={b.name} station={b.station} className="size-10 shrink-0 rounded-md text-[10px]" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-bold text-ink">{b.name}</p>
                          <p className="text-[11px] text-muted">{t("dashboard.portions", { count: b.quantity })}</p>
                        </div>
                        <span className="num text-[13px] font-semibold text-ink">{compactMoney(b.revenue)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
