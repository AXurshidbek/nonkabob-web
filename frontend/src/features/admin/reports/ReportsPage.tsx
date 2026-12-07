import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DateInput } from "@/components/ui/input";
import { PageHeader, StatCard } from "@/components/ui/misc";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { compactMoney, money, qty } from "@/lib/format";
import { todayISO } from "@/lib/utils";
import { downloadCsv } from "../shared/forms";

const BRAND = "#0e3b3d";
const AXIS = { fontSize: 11, fontFamily: "IBM Plex Mono", fill: "#6b7478" };

interface Envelope<T> { from: string; to: string; data: T }
interface Sales {
  totals: { revenue: string; orders: number; discounts: string; service: string; tax: string; cancelled_orders: number; cancelled_value: string };
  by_day: { day: string; revenue: string; orders: number; discounts: string; service: string }[];
  by_type: { order_type: string; revenue: string; orders: number }[];
  by_source: { source: string; revenue: string; orders: number }[];
}
interface ProductRow { product_id: number; product_name: string; product__category__name: string; quantity: number; revenue: string; orders: number }
interface Payments { by_method: { method__name: string; method__kind: string; total: string; count: number }[]; total_collected: string; total_refunded: string }
interface InventoryReport { stock_value: string; movements: { ingredient__name: string; ingredient__unit: string; kind: string; quantity: string }[] }
interface EmployeeRow { user_id: number; name: string; orders: number; revenue: string; payments: number; collected: string }

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function useReport<T>(name: string, from: string, to: string) {
  return useQuery({ queryKey: ["reports", name, from, to], queryFn: () => api.get<Envelope<T>>(`/reports/${name}/`, { from, to }) });
}

function Section<T>({ q, children }: { q: { isLoading: boolean; error: unknown; data?: Envelope<T>; refetch: () => unknown }; children: (d: T) => ReactNode }) {
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return q.data ? <>{children(q.data.data)}</> : null;
}

function SalesReport({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const q = useReport<Sales>("sales", from, to);
  return (
    <Section q={q}>{(d) => (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label={t("reports.revenue")} value={money(d.totals.revenue)} />
          <StatCard label={t("reports.orders")} value={d.totals.orders} />
          <StatCard label={t("reports.discounts")} value={money(d.totals.discounts)} />
          <StatCard label={t("reports.serviceCharges")} value={money(d.totals.service)} />
          <StatCard label={t("reports.cancelled")} value={d.totals.cancelled_orders} hint={money(d.totals.cancelled_value)} />
        </div>
        <Card>
          <CardHeader title={`${t("reports.revenue")} · ${t("reports.byDay")}`} actions={
            <Button size="sm" variant="secondary" onClick={() => downloadCsv(`sales_${from}_${to}.csv`, [
              ["day", "orders", "revenue", "discounts", "service"], ...d.by_day.map((r) => [r.day, r.orders, r.revenue, r.discounts, r.service])])}>
              <Download /> {t("reports.exportCsv")}
            </Button>} />
          <CardBody>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.by_day.map((r) => ({ ...r, value: Number(r.revenue) }))} margin={{ top: 8, right: 4, left: -8, bottom: 0 }} barCategoryGap="24%">
                  <CartesianGrid vertical={false} stroke="#e3e6e8" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tick={AXIS} tickFormatter={(v: string) => v.slice(5)} />
                  <YAxis tickLine={false} axisLine={false} tick={AXIS} tickFormatter={(v) => compactMoney(v)} />
                  <Tooltip cursor={{ fill: "#f4f5f6" }} formatter={(v) => [money(Number(v)), t("reports.revenue")]}
                    contentStyle={{ borderRadius: 8, border: "1px solid #e3e6e8", fontSize: 12 }} />
                  <Bar dataKey="value" fill={BRAND} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardBody>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title={t("reports.byType")} />
            <DataTable rows={d.by_type} rowKey={(r) => r.order_type} dense columns={[
              { key: "t", header: t("common.type"), cell: (r) => t(`orderType.${r.order_type}`, { defaultValue: r.order_type }) },
              { key: "o", header: t("reports.orders"), align: "right", cell: (r) => <span className="num">{r.orders}</span> },
              { key: "r", header: t("reports.revenue"), align: "right", cell: (r) => <span className="num font-semibold text-ink">{money(r.revenue)}</span> },
            ]} />
          </Card>
          <Card>
            <CardHeader title={t("reports.bySource")} />
            <DataTable rows={d.by_source} rowKey={(r) => r.source} dense columns={[
              { key: "s", header: t("common.source"), cell: (r) => t(`source.${r.source}`, { defaultValue: r.source }) },
              { key: "o", header: t("reports.orders"), align: "right", cell: (r) => <span className="num">{r.orders}</span> },
              { key: "r", header: t("reports.revenue"), align: "right", cell: (r) => <span className="num font-semibold text-ink">{money(r.revenue)}</span> },
            ]} />
          </Card>
        </div>
      </div>
    )}</Section>
  );
}

function ProductsReport({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const q = useReport<ProductRow[]>("products", from, to);
  return (
    <Section q={q}>{(rows) => (
      <Card>
        <CardHeader title={t("reports.products")} actions={
          <Button size="sm" variant="secondary" onClick={() => downloadCsv(`products_${from}_${to}.csv`, [
            ["product", "category", "quantity", "orders", "revenue"], ...rows.map((r) => [r.product_name, r.product__category__name, r.quantity, r.orders, r.revenue])])}>
            <Download /> {t("reports.exportCsv")}
          </Button>} />
        <DataTable rows={rows} rowKey={(r) => `${r.product_id}-${r.product_name}`} dense columns={[
          { key: "n", header: t("common.name"), cell: (r) => <span className="font-semibold text-ink">{r.product_name}</span> },
          { key: "c", header: t("menu.category"), cell: (r) => r.product__category__name ?? "—" },
          { key: "q", header: t("reports.qtySold"), align: "right", cell: (r) => <span className="num">{r.quantity}</span> },
          { key: "o", header: t("reports.orders"), align: "right", cell: (r) => <span className="num">{r.orders}</span> },
          { key: "r", header: t("reports.revenue"), align: "right", cell: (r) => <span className="num font-semibold text-ink">{money(r.revenue)}</span> },
        ]} />
      </Card>
    )}</Section>
  );
}

function PaymentsReport({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const q = useReport<Payments>("payments", from, to);
  return (
    <Section q={q}>{(d) => (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <StatCard label={t("reports.collected")} value={money(d.total_collected)} />
          <StatCard label={t("reports.refunded")} value={money(d.total_refunded)} />
        </div>
        <Card>
          <CardHeader title={t("reports.payments")} actions={
            <Button size="sm" variant="secondary" onClick={() => downloadCsv(`payments_${from}_${to}.csv`, [
              ["method", "count", "total"], ...d.by_method.map((r) => [r.method__name, r.count, r.total])])}>
              <Download /> {t("reports.exportCsv")}
            </Button>} />
          <DataTable rows={d.by_method} rowKey={(r) => r.method__name} dense columns={[
            { key: "m", header: t("finance.method"), cell: (r) => <span className="font-semibold text-ink">{r.method__name}</span> },
            { key: "c", header: t("finance.payments"), align: "right", cell: (r) => <span className="num">{r.count}</span> },
            { key: "t", header: t("common.total"), align: "right", cell: (r) => <span className="num font-semibold text-ink">{money(r.total)}</span> },
          ]} />
        </Card>
      </div>
    )}</Section>
  );
}

function InventoryReportView({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const q = useReport<InventoryReport>("inventory", from, to);
  return (
    <Section q={q}>{(d) => (
      <div className="space-y-4">
        <StatCard label={t("reports.stockValue")} value={money(d.stock_value)} className="max-w-xs" />
        <Card>
          <CardHeader title={t("inventory.movements")} actions={
            <Button size="sm" variant="secondary" onClick={() => downloadCsv(`inventory_${from}_${to}.csv`, [
              ["ingredient", "unit", "kind", "quantity"], ...d.movements.map((r) => [r.ingredient__name, r.ingredient__unit, r.kind, r.quantity])])}>
              <Download /> {t("reports.exportCsv")}
            </Button>} />
          <DataTable rows={d.movements} rowKey={(r) => `${r.ingredient__name}-${r.kind}`} dense columns={[
            { key: "i", header: t("inventory.ingredients"), cell: (r) => <span className="font-semibold text-ink">{r.ingredient__name}</span> },
            { key: "k", header: t("inventory.kind"), cell: (r) => t(`inventory.kinds.${r.kind}` as "inventory.kinds.purchase", { defaultValue: r.kind }) },
            { key: "q", header: t("common.quantity"), align: "right", cell: (r) => <span className="num">{qty(r.quantity)} {r.ingredient__unit}</span> },
          ]} />
        </Card>
      </div>
    )}</Section>
  );
}

function EmployeesReport({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const q = useReport<EmployeeRow[]>("employees", from, to);
  return (
    <Section q={q}>{(rows) => (
      <Card>
        <CardHeader title={t("reports.employees")} actions={
          <Button size="sm" variant="secondary" onClick={() => downloadCsv(`employees_${from}_${to}.csv`, [
            ["employee", "orders", "revenue", "payments", "collected"], ...rows.map((r) => [r.name, r.orders, r.revenue, r.payments, r.collected])])}>
            <Download /> {t("reports.exportCsv")}
          </Button>} />
        <DataTable rows={rows} rowKey={(r) => r.user_id} dense columns={[
          { key: "n", header: t("reports.employee"), cell: (r) => <span className="font-semibold text-ink">{r.name}</span> },
          { key: "o", header: t("reports.orders"), align: "right", cell: (r) => <span className="num">{r.orders}</span> },
          { key: "r", header: t("reports.revenue"), align: "right", cell: (r) => <span className="num">{money(r.revenue)}</span> },
          { key: "p", header: t("finance.payments"), align: "right", cell: (r) => <span className="num">{r.payments}</span> },
          { key: "c", header: t("reports.collected"), align: "right", cell: (r) => <span className="num font-semibold text-ink">{money(r.collected)}</span> },
        ]} />
      </Card>
    )}</Section>
  );
}

export default function ReportsPage() {
  const { t } = useTranslation();
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayISO());
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("reports.title")} actions={<>
        <DateInput value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label={t("common.from")} />
        <DateInput value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label={t("common.to")} />
      </>} />
      <Tabs defaultValue="sales">
        <TabsList>
          <TabsTrigger value="sales">{t("reports.sales")}</TabsTrigger>
          <TabsTrigger value="products">{t("reports.products")}</TabsTrigger>
          <TabsTrigger value="payments">{t("reports.payments")}</TabsTrigger>
          <TabsTrigger value="inventory">{t("reports.inventory")}</TabsTrigger>
          <TabsTrigger value="employees">{t("reports.employees")}</TabsTrigger>
        </TabsList>
        <TabsContent value="sales"><SalesReport from={from} to={to} /></TabsContent>
        <TabsContent value="products"><ProductsReport from={from} to={to} /></TabsContent>
        <TabsContent value="payments"><PaymentsReport from={from} to={to} /></TabsContent>
        <TabsContent value="inventory"><InventoryReportView from={from} to={to} /></TabsContent>
        <TabsContent value="employees"><EmployeesReport from={from} to={to} /></TabsContent>
      </Tabs>
    </div>
  );
}
