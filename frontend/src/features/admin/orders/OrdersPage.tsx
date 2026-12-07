import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { DateInput, Input, Select } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { EmptyState } from "@/components/ui/states";
import { api, type Page } from "@/lib/api";
import { dateTime, money, orderNo } from "@/lib/format";
import type { OrderSummary } from "@/lib/types";
import { OrderDrawer } from "./OrderDrawer";

const STATUSES = ["pending_approval", "draft", "new", "confirmed", "preparing", "ready", "completed", "cancelled"];

export default function OrdersPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [ordering, setOrdering] = useState("-created_at");
  const filters = {
    search: params.get("search") ?? "",
    status: params.get("status") ?? "",
    order_type: params.get("type") ?? "",
    source: params.get("source") ?? "",
    created_from: params.get("from") ?? "",
    created_to: params.get("to") ?? "",
  };
  const selected = params.get("order") ? Number(params.get("order")) : null;

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  const q = useQuery({
    queryKey: ["orders", "list", filters, page, ordering],
    queryFn: () => api.get<Page<OrderSummary>>("/orders/", { ...filters, page, ordering }),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("orders.title")} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
            <Input
              className="pl-8"
              placeholder={t("orders.searchPlaceholder")}
              defaultValue={filters.search}
              onKeyDown={(e) => e.key === "Enter" && set("search", e.currentTarget.value)}
              onBlur={(e) => e.target.value !== filters.search && set("search", e.target.value)}
              aria-label={t("common.search")}
            />
          </div>
          <Select className="w-auto" value={filters.status} onChange={(e) => set("status", e.target.value)} aria-label={t("common.status")}>
            <option value="">{t("orders.allStatuses")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </Select>
          <Select className="w-auto" value={filters.order_type} onChange={(e) => set("type", e.target.value)} aria-label={t("common.type")}>
            <option value="">{t("orders.allTypes")}</option>
            {["dine_in", "takeaway", "delivery"].map((s) => <option key={s} value={s}>{t(`orderType.${s}`)}</option>)}
          </Select>
          <Select className="w-auto" value={filters.source} onChange={(e) => set("source", e.target.value)} aria-label={t("common.source")}>
            <option value="">{t("orders.allSources")}</option>
            {["pos", "qr", "website", "phone"].map((s) => <option key={s} value={s}>{t(`source.${s}`)}</option>)}
          </Select>
          <DateInput value={filters.created_from} onChange={(e) => set("from", e.target.value)} aria-label={t("common.from")} />
          <DateInput value={filters.created_to} onChange={(e) => set("to", e.target.value)} aria-label={t("common.to")} />
        </div>
        <DataTable
          rows={q.data?.results}
          isLoading={q.isLoading}
          error={q.error}
          onRetry={() => q.refetch()}
          rowKey={(o) => o.id}
          onRowClick={(o) => set("order", String(o.id))}
          ordering={ordering}
          onOrderingChange={setOrdering}
          page={page}
          total={q.data?.count}
          onPageChange={setPage}
          empty={<EmptyState title={t("orders.noOrders")} />}
          columns={[
            { key: "number", header: t("orders.number"), sortField: "number",
              cell: (o) => <span className="num font-semibold text-ink">{orderNo(o.number)}</span> },
            { key: "type", header: t("common.type"), cell: (o) => (
              <div className="flex items-center gap-1.5">
                <span className="text-ink">{t(`orderType.${o.order_type}`)}</span>
                {o.source !== "pos" && <Badge tone="info">{t(`source.${o.source}`)}</Badge>}
                {o.is_priority && <Badge tone="accent">!</Badge>}
              </div>
            ) },
            { key: "who", header: `${t("orders.table")} / ${t("orders.customer")}`, cell: (o) =>
              o.table_number ? t("orders.tableN", { n: o.table_number }) : o.customer_name || "—" },
            { key: "items", header: t("common.items"), cell: (o) => <span className="line-clamp-1 max-w-72 text-xs">{o.items_summary}</span> },
            { key: "status", header: t("common.status"), cell: (o) => <StatusBadge status={o.status} /> },
            { key: "created", header: t("orders.placedAt"), sortField: "created_at", cell: (o) => <span className="text-xs whitespace-nowrap">{dateTime(o.created_at)}</span> },
            { key: "total", header: t("common.total"), align: "right", sortField: "total",
              cell: (o) => <span className="num font-semibold text-ink">{money(o.total)}</span> },
          ]}
        />
      </Card>
      <OrderDrawer orderId={selected} onClose={() => set("order", "")} />
    </div>
  );
}
