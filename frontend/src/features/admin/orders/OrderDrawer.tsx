import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Drawer } from "@/components/ui/dialog";
import { KeyValue } from "@/components/ui/misc";
import { QueryState } from "@/components/ui/states";
import { api, errorMessage } from "@/lib/api";
import { dateTime, money, orderNo } from "@/lib/format";
import type { OrderDetail } from "@/lib/types";
import { useAuthStore, useCan } from "@/stores/auth";

export function OrderDrawer({ orderId, onClose }: { orderId: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const allowed = useCan();
  const rate = useAuthStore((s) => s.session?.restaurant?.service_charge_rate ?? "0");
  const [cancelOpen, setCancelOpen] = useState(false);
  const q = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => api.get<OrderDetail>(`/orders/${orderId}/`),
    enabled: orderId !== null,
  });
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post<OrderDetail>(`/orders/${orderId}/${path}/`, body),
    onSuccess: (data) => {
      qc.setQueryData(["orders", "detail", orderId], data);
      qc.invalidateQueries({ queryKey: ["orders"] });
      setCancelOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const o = q.data;
  const open = ["pending_approval", "new", "confirmed", "preparing", "ready", "draft"].includes(o?.status ?? "");

  return (
    <Drawer
      open={orderId !== null}
      onOpenChange={(v) => !v && onClose()}
      title={o ? `${t("orders.order")} ${orderNo(o.number)}` : t("orders.order")}
      description={o ? `${t(`orderType.${o.order_type}`)} · ${t(`source.${o.source}`)} · ${dateTime(o.created_at)}` : undefined}
      footer={
        o && open ? (
          <div className="flex flex-wrap justify-end gap-2">
            {o.status === "pending_approval" && allowed("qr_ordering", "update") && (
              <Button loading={action.isPending} onClick={() => action.mutate({ path: "approve" })}>{t("orders.approve")}</Button>
            )}
            {o.status === "draft" && allowed("pos", "update") && (
              <Button loading={action.isPending} onClick={() => action.mutate({ path: "send" })}>{t("orders.sendToKitchen")}</Button>
            )}
            {["new", "confirmed", "preparing", "ready"].includes(o.status) && allowed("orders", "update") && (
              <Button variant="success" loading={action.isPending} onClick={() => action.mutate({ path: "complete" })}>
                {t("orders.complete")}
              </Button>
            )}
            {allowed("orders", "delete") && (
              <Button variant="danger-outline" onClick={() => setCancelOpen(true)}>{t("orders.cancelOrder")}</Button>
            )}
          </div>
        ) : undefined
      }
    >
      <QueryState query={q}>
        {(o) => (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={o.status} />
              {o.is_priority && <Badge tone="accent">{t("orders.priority")}</Badge>}
              {o.table_number && <Badge tone="brand">{t("orders.tableN", { n: o.table_number })}</Badge>}
              {o.bill_status && <Badge tone="neutral">{t("orders.bill")}: {t(`status.${o.bill_status}`)}</Badge>}
            </div>
            {(o.customer_name || o.customer_phone) && (
              <div className="rounded-lg border border-line p-3 text-sm">
                <p className="font-semibold text-ink">{o.customer_name}</p>
                <p className="text-muted">{o.customer_phone}</p>
                {o.delivery && (
                  <p className="mt-1 text-ink-2">
                    {o.delivery.address} {o.delivery.address_details} · {t(`status.${o.delivery.status}`)}
                    {o.delivery.courier_name ? ` · ${o.delivery.courier_name}` : ""}
                  </p>
                )}
                {o.pickup_time && <p className="mt-1 text-ink-2">{t("orders.pickup")}: {dateTime(o.pickup_time)}</p>}
              </div>
            )}
            <div>
              <h4 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{t("common.items")}</h4>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {o.items.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">
                        <span className="num">{i.quantity}×</span> {i.product_name}
                        {i.variant_name && <span className="font-normal text-muted"> · {i.variant_name}</span>}
                      </p>
                      {i.addons.length > 0 && <p className="text-xs text-muted">+ {i.addons.map((a) => a.name).join(", ")}</p>}
                      {i.note && <p className="mt-0.5 text-xs text-accent-600">{i.note}</p>}
                    </div>
                    <span className="num shrink-0 text-sm text-ink">{money(i.line_total)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-1.5 rounded-lg bg-canvas p-3">
              <KeyValue label={t("common.subtotal")} value={money(o.subtotal)} />
              {Number(o.discount_amount) > 0 && <KeyValue label={`${t("common.discount")} (${Number(o.discount_percent)}%)`} value={`−${money(o.discount_amount)}`} />}
              {Number(o.service_charge_amount) > 0 && <KeyValue label={t("common.serviceCharge", { rate: Number(rate) })} value={money(o.service_charge_amount)} />}
              {Number(o.delivery_fee) > 0 && <KeyValue label={t("common.deliveryFee")} value={money(o.delivery_fee)} />}
              {Number(o.tax_amount) > 0 && <KeyValue label={t("common.tax")} value={money(o.tax_amount)} />}
              <KeyValue label={t("common.total")} value={money(o.total)} strong className="border-t border-line pt-1.5" />
            </div>
            {o.note && <p className="rounded-md bg-warn-50 px-3 py-2 text-sm text-warn-600">{o.note}</p>}
            {o.cancel_reason && <p className="rounded-md bg-danger-50 px-3 py-2 text-sm text-danger-600">{o.cancel_reason}</p>}
            <div>
              <h4 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{t("orders.history")}</h4>
              <ol className="space-y-2 border-l border-line pl-4">
                {o.status_history.map((h, idx) => (
                  <li key={idx} className="relative text-sm">
                    <span className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-brand-700" />
                    <span className="font-semibold text-ink">{t(`status.${h.to_status}`)}</span>
                    <span className="text-muted"> · {dateTime(h.created_at)}{h.changed_by_name ? ` · ${h.changed_by_name}` : ""}</span>
                    {h.note && <p className="text-xs text-muted">{h.note}</p>}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </QueryState>
      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t("orders.cancelOrder")}
        danger
        requireReason
        reasonLabel={t("orders.cancelReason")}
        loading={action.isPending}
        onConfirm={(reason) => action.mutate({ path: "cancel", body: { reason } })}
      />
    </Drawer>
  );
}
