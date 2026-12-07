import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { KeyValue } from "@/components/ui/misc";
import { QueryState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, errorMessage } from "@/lib/api";
import { money } from "@/lib/format";
import type { Bill, PaymentMethod } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { printBillReceipt } from "./receipt";

interface PayArgs { amount: string; methodId: number; tendered?: string; payerLabel?: string; allocations?: [number, string][] }

function MethodPicker({ methods, value, onChange }: { methods: PaymentMethod[]; value: number | null; onChange: (id: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {methods.filter((m) => m.is_active).map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => onChange(m.id)}
          className={cn(
            "h-12 rounded-lg border text-sm font-semibold transition-colors",
            value === m.id ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface hover:bg-canvas",
          )}
        >
          {m.name}
        </button>
      ))}
    </div>
  );
}

export function CheckoutDialog({ billId, open, onOpenChange, onPaid }: {
  billId: number | null; open: boolean; onOpenChange: (v: boolean) => void; onPaid?: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const rate = useAuthStore((s) => s.session?.restaurant?.service_charge_rate ?? "0");
  const bill = useQuery({ queryKey: ["bill", billId], queryFn: () => api.get<Bill>(`/finance/bills/${billId}/`), enabled: open && !!billId });
  const methods = useQuery({ queryKey: ["payment-methods"], queryFn: () => api.get<PaymentMethod[]>("/finance/payment-methods/"), enabled: open });
  const [methodId, setMethodId] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [tendered, setTendered] = useState("");
  const [parts, setParts] = useState(2);
  const [shares, setShares] = useState<string[] | null>(null);
  const [groups, setGroups] = useState<number[][]>([[], []]);
  const [activeGroup, setActiveGroup] = useState(0);
  const [groupAmounts, setGroupAmounts] = useState<{ amount: string; allocations: [number, string][] }[] | null>(null);
  const [paidGroups, setPaidGroups] = useState<Set<number>>(new Set());

  const method = methods.data?.find((m) => m.id === methodId) ?? null;
  const due = Number(bill.data?.balance_due ?? 0);

  const billItems = useQuery({
    queryKey: ["bill-items", billId, bill.data?.total],
    queryFn: () => api.get<{ id: number; product_name: string; quantity: number; line_total: string }[]>(`/finance/bills/${billId}/items/`),
    enabled: open && !!billId,
  });
  const items = billItems.data ?? [];

  const pay = useMutation({
    mutationFn: (a: PayArgs) =>
      api.post<Bill>(`/finance/bills/${billId}/pay/`, {
        method: a.methodId, amount: a.amount, tendered: a.tendered || null, payer_label: a.payerLabel ?? "",
        allocations: a.allocations ?? [],
      }, { idempotencyKey: uid() }),
    onSuccess: (b) => {
      qc.setQueryData(["bill", billId], b);
      qc.invalidateQueries({ queryKey: ["tables"] });
      qc.invalidateQueries({ queryKey: ["pos"] });
      qc.invalidateQueries({ queryKey: ["shift"] });
      toast.success(b.status === "paid" ? t("pos.fullyPaid") : t("pos.paymentDone"));
      setAmount("");
      setTendered("");
      if (b.status === "paid") onPaid?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const splitEqual = useMutation({
    mutationFn: () => api.post<{ shares: string[] }>(`/finance/bills/${billId}/split-equal/`, { parts }),
    onSuccess: (r) => setShares(r.shares),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const splitItems = useMutation({
    mutationFn: () => api.post<{ groups: { amount: string; allocations: [number, string][] }[] }>(
      `/finance/bills/${billId}/split-items/`, { groups: groups.filter((g) => g.length) }),
    onSuccess: (r) => { setGroupAmounts(r.groups); setPaidGroups(new Set()); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const requireMethod = () => {
    if (!methodId) {
      toast.error(t("pos.method"));
      return false;
    }
    return true;
  };
  const payAmount = amount || String(due);
  const change = method?.kind === "cash" && tendered ? Math.max(0, Number(tendered) - Number(payAmount)) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={t("pos.checkout")}
      description={bill.data ? `${t("finance.billN", { n: bill.data.number })}${bill.data.table_number ? ` · ${t("orders.tableN", { n: bill.data.table_number })}` : ""}` : undefined}>
      <QueryState query={bill}>
        {(b) => (
          <div className="grid gap-5 md:grid-cols-[1fr_15rem]">
            <div className="min-w-0">
              {b.status === "paid" ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <CheckCircle2 className="size-12 text-ok-600" />
                  <p className="mt-3 text-lg font-bold">{t("pos.fullyPaid")}</p>
                  <Button className="mt-5" variant="secondary" onClick={() => printBillReceipt(b.id).catch((e) => toast.error(errorMessage(e)))}>
                    <Printer /> {t("pos.receipt")}
                  </Button>
                </div>
              ) : (
                <Tabs defaultValue="full">
                  <TabsList>
                    <TabsTrigger value="full">{t("pos.checkout")}</TabsTrigger>
                    <TabsTrigger value="equal">{t("pos.splitEqual")}</TabsTrigger>
                    <TabsTrigger value="items">{t("pos.splitItems")}</TabsTrigger>
                  </TabsList>
                  <div className="mt-4">
                    {methods.data && <MethodPicker methods={methods.data} value={methodId} onChange={setMethodId} />}
                  </div>
                  <TabsContent value="full" className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t("pos.payAmount")}>
                        {(id) => <Input id={id} className="num h-11 text-base" inputMode="decimal" placeholder={String(due)} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />}
                      </Field>
                      {method?.kind === "cash" && (
                        <Field label={t("pos.tendered")} hint={change ? `${t("pos.changeDue")}: ${money(change)}` : undefined}>
                          {(id) => <Input id={id} className="num h-11 text-base" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value.replace(/[^\d.]/g, ""))} />}
                        </Field>
                      )}
                    </div>
                    <Button size="xl" className="w-full" loading={pay.isPending}
                      onClick={() => requireMethod() && pay.mutate({ amount: payAmount, methodId: methodId!, tendered })}>
                      {t("pos.pay", { amount: money(payAmount) })}
                    </Button>
                  </TabsContent>
                  <TabsContent value="equal" className="space-y-3">
                    <div className="flex items-end gap-2">
                      <Field label={t("pos.parts")}>
                        {(id) => <Input id={id} type="number" min={2} max={50} className="w-24" value={parts} onChange={(e) => setParts(Number(e.target.value))} />}
                      </Field>
                      <Button variant="secondary" loading={splitEqual.isPending} onClick={() => splitEqual.mutate()}>{t("pos.calculate")}</Button>
                    </div>
                    {shares && (
                      <ul className="divide-y divide-line rounded-lg border border-line">
                        {shares.map((s, i) => (
                          <li key={i} className="flex items-center justify-between px-3 py-2">
                            <span className="text-sm">{t("pos.guestN", { n: i + 1 })}</span>
                            <div className="flex items-center gap-3">
                              <span className="num text-sm font-semibold">{money(s)}</span>
                              <Button size="sm" loading={pay.isPending} disabled={Number(s) > due}
                                onClick={() => requireMethod() && pay.mutate({ amount: s, methodId: methodId!, payerLabel: t("pos.guestN", { n: i + 1 }) })}>
                                {t("pos.payShare")}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </TabsContent>
                  <TabsContent value="items" className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {groups.map((g, i) => (
                        <button key={i} type="button" onClick={() => setActiveGroup(i)}
                          className={cn("rounded-md border px-3 py-1.5 text-xs font-semibold",
                            activeGroup === i ? "border-brand-900 bg-brand-900 text-white" : "border-line")}>
                          {t("pos.group", { n: i + 1 })} ({g.length})
                        </button>
                      ))}
                      <Button size="sm" variant="ghost" onClick={() => setGroups([...groups, []])}>+ {t("pos.addGroup")}</Button>
                    </div>
                    <p className="text-xs text-muted">{t("pos.assignItems")}</p>
                    <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                      {items.map((it) => {
                        const gi = groups.findIndex((g) => g.includes(it.id));
                        return (
                          <li key={it.id}>
                            <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-canvas"
                              onClick={() => {
                                setGroupAmounts(null);
                                setGroups(groups.map((g, i) => {
                                  const without = g.filter((x) => x !== it.id);
                                  return i === activeGroup && gi !== activeGroup ? [...without, it.id] : without;
                                }));
                              }}>
                              <span>{it.quantity}× {it.product_name}</span>
                              <span className="flex items-center gap-2">
                                <span className="num text-xs">{money(it.line_total)}</span>
                                {gi >= 0 && <span className="rounded bg-brand-50 px-1.5 text-[11px] font-semibold text-brand-800">G{gi + 1}</span>}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <Button variant="secondary" loading={splitItems.isPending} disabled={!groups.some((g) => g.length)} onClick={() => splitItems.mutate()}>
                      {t("pos.calculate")}
                    </Button>
                    {groupAmounts && (
                      <ul className="divide-y divide-line rounded-lg border border-line">
                        {groupAmounts.map((g, i) => (
                          <li key={i} className="flex items-center justify-between px-3 py-2">
                            <span className="text-sm">{t("pos.group", { n: i + 1 })}</span>
                            <div className="flex items-center gap-3">
                              <span className="num text-sm font-semibold">{money(g.amount)}</span>
                              <Button size="sm" disabled={paidGroups.has(i) || Number(g.amount) > due} loading={pay.isPending}
                                onClick={() => requireMethod() && pay.mutate(
                                  { amount: g.amount, methodId: methodId!, payerLabel: t("pos.group", { n: i + 1 }), allocations: g.allocations },
                                  { onSuccess: () => setPaidGroups(new Set([...paidGroups, i])) },
                                )}>
                                {paidGroups.has(i) ? t("common.paid") : t("pos.payShare")}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </TabsContent>
                </Tabs>
              )}
            </div>
            <aside className="space-y-1.5 rounded-lg bg-canvas p-4 text-sm">
              <KeyValue label={t("common.subtotal")} value={money(b.subtotal)} />
              {Number(b.discount_amount) > 0 && <KeyValue label={t("common.discount")} value={`−${money(b.discount_amount)}`} />}
              {Number(b.service_charge_amount) > 0 && <KeyValue label={t("common.serviceCharge", { rate: Number(rate) })} value={money(b.service_charge_amount)} />}
              {Number(b.delivery_fee) > 0 && <KeyValue label={t("common.deliveryFee")} value={money(b.delivery_fee)} />}
              <KeyValue label={t("common.total")} value={money(b.total)} strong className="border-t border-line pt-1.5" />
              <KeyValue label={t("common.paid")} value={money(Number(b.paid_amount) - Number(b.refunded_amount))} />
              <KeyValue label={t("common.balanceDue")} value={money(b.balance_due)} strong className="text-accent-600" />
              {b.payments.length > 0 && (
                <div className="mt-3 border-t border-line pt-2">
                  <p className="mb-1 text-xs font-bold text-muted uppercase">{t("pos.payments")}</p>
                  {b.payments.map((p) => (
                    <KeyValue key={p.id} label={`${p.method_name}${p.payer_label ? ` · ${p.payer_label}` : ""}`} value={money(p.amount)} className="text-xs" />
                  ))}
                </div>
              )}
              {b.status !== "paid" && (
                <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => printBillReceipt(b.id).catch((e) => toast.error(errorMessage(e)))}>
                  <Printer /> {t("common.print")}
                </Button>
              )}
            </aside>
          </div>
        )}
      </QueryState>
    </Dialog>
  );
}
