import { useQuery } from "@tanstack/react-query";
import { MapPin, Phone } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { PageHeader, Segmented } from "@/components/ui/misc";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api, type Page } from "@/lib/api";
import { money, orderNo, time } from "@/lib/format";
import type { Delivery } from "@/lib/types";
import { useCan } from "@/stores/auth";
import { useAction } from "../shared/forms";

const ACTIVE = "pending,assigned,picked_up";

export default function DeliveryPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [view, setView] = useState<"active" | "done">("active");
  const q = useQuery({
    queryKey: ["deliveries", view],
    queryFn: () => api.get<Page<Delivery>>("/deliveries/", view === "active" ? { status__in: ACTIVE, page_size: 100 } : { status__in: "delivered,failed", page_size: 50, ordering: "-created_at" }),
    refetchInterval: 30_000,
  });
  const couriers = useQuery({ queryKey: ["deliveries", "couriers"], queryFn: () => api.get<{ id: number; name: string }[]>("/deliveries/couriers/") });
  const opts = { invalidate: [["deliveries"], ["orders"]], success: t("common.saved") };
  const assign = useAction(({ id, courier }: { id: number; courier: number }) => api.post(`/deliveries/${id}/assign/`, { courier }), opts);
  const status = useAction(({ id, s }: { id: number; s: string }) => api.post(`/deliveries/${id}/status/`, { status: s, note: "" }), opts);
  const rows = q.data?.results ?? [];
  const columns = view === "active" ? ["pending", "assigned", "picked_up"] : ["delivered", "failed"];
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("delivery.title")} actions={
        <Segmented value={view} onChange={setView} options={[{ value: "active", label: t("common.active") }, { value: "done", label: t("status.completed") }]} />} />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
        <Card><EmptyState title={t("delivery.noDeliveries")} /></Card>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
          {columns.map((col) => (
            <section key={col} className="min-w-0">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-bold">{t(`status.${col}`)} <span className="num text-muted">{rows.filter((d) => d.status === col).length}</span></h2>
              <div className="space-y-3">
                {rows.filter((d) => d.status === col).map((d) => (
                  <Card key={d.id} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="num text-base font-bold text-ink">{orderNo(d.order_number)}</p>
                        <p className="text-xs text-muted">{time(d.created_at)} · <StatusBadge status={d.order_status} /></p>
                      </div>
                      <span className="num font-semibold">{money(d.order_total)}</span>
                    </div>
                    <p className="mt-3 text-sm font-semibold">{d.customer_name}</p>
                    <a href={`tel:${d.customer_phone}`} className="flex items-center gap-1.5 text-xs text-brand-800"><Phone className="size-3" /> {d.customer_phone}</a>
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-ink-2"><MapPin className="mt-0.5 size-3 shrink-0" /> {d.address}{d.address_details && `, ${d.address_details}`}</p>
                    {d.courier_name && <p className="mt-2 text-xs text-muted">{t("kds.courierLabel", { name: d.courier_name })}</p>}
                    {can("delivery", "update") && view === "active" && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(d.status === "pending" || d.status === "assigned") && (
                          <Select className="h-8 w-auto text-xs" value={d.courier ?? ""} aria-label={t("delivery.assignCourier")}
                            onChange={(e) => e.target.value && assign.mutate({ id: d.id, courier: Number(e.target.value) })}>
                            <option value="">{t("delivery.assignCourier")}</option>
                            {couriers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </Select>
                        )}
                        {d.status === "assigned" && <Button size="sm" variant="secondary" onClick={() => status.mutate({ id: d.id, s: "picked_up" })}>{t("delivery.pickedUp")}</Button>}
                        {d.status === "picked_up" && <Button size="sm" variant="success" onClick={() => status.mutate({ id: d.id, s: "delivered" })}>{t("delivery.delivered")}</Button>}
                        <Button size="sm" variant="danger-outline" onClick={() => status.mutate({ id: d.id, s: "failed" })}>{t("delivery.failed")}</Button>
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
