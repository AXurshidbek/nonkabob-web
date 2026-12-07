import { useQuery } from "@tanstack/react-query";
import { Printer, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, Drawer } from "@/components/ui/dialog";
import { DateInput, Field, Input, Select, Textarea } from "@/components/ui/input";
import { KeyValue, PageHeader } from "@/components/ui/misc";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { printBillReceipt } from "@/features/pos/receipt";
import { api, errorMessage, type Page } from "@/lib/api";
import { dateTime, money, orderNo } from "@/lib/format";
import type { Bill, Payment, PaymentMethod, Shift } from "@/lib/types";
import { uid } from "@/lib/utils";
import { useCan } from "@/stores/auth";
import { toast } from "sonner";
import { useAction } from "../shared/forms";

interface Invoice { id: number; number: string; bill: number; bill_number: number; customer_name: string; customer_tax_id: string; issued_at: string }

function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <DateInput value={from} onChange={(e) => onChange(e.target.value, to)} aria-label={t("common.from")} />
      <DateInput value={to} onChange={(e) => onChange(from, e.target.value)} aria-label={t("common.to")} />
    </>
  );
}

function RefundDialog({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(uid());
  const refunded = payment?.refunds.reduce((s, r) => s + Number(r.amount), 0) ?? 0;
  const max = payment ? Number(payment.amount) - refunded : 0;
  const refund = useAction(() => api.post(`/finance/payments/${payment!.id}/refund/`, { amount, reason }, { idempotencyKey: key }), {
    invalidate: [["finance"]], success: t("finance.refundDone"),
    onSuccess: () => { setAmount(""); setReason(""); setKey(uid()); onClose(); },
  });
  return (
    <Dialog open={!!payment} onOpenChange={(v) => !v && onClose()} size="sm" title={t("finance.refund")}
      description={payment ? `${payment.method_name} · ${money(payment.amount)}` : undefined}
      footer={<Button variant="danger" type="submit" form="refund-form" loading={refund.isPending}>{t("finance.refund")}</Button>}>
      <form id="refund-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); refund.mutate(undefined); }}>
        <Field label={t("finance.refundAmount")} hint={`≤ ${money(max)}`}>{(id) => (
          <Input id={id} required type="number" step="any" min="0.01" max={max} value={amount} onChange={(e) => setAmount(e.target.value)} />
        )}</Field>
        <Field label={t("common.reason")}>{(id) => <Textarea id={id} required value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </form>
    </Dialog>
  );
}

function BillDrawer({ billId, onClose }: { billId: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const [refundFor, setRefundFor] = useState<Payment | null>(null);
  const [invoice, setInvoice] = useState<{ customer_name: string; customer_tax_id: string } | null>(null);
  const q = useQuery({ queryKey: ["finance", "bill", billId], queryFn: () => api.get<Bill>(`/finance/bills/${billId}/`), enabled: !!billId });
  const issue = useAction(() => api.post<Invoice>(`/finance/bills/${billId}/invoice/`, invoice), {
    invalidate: [["finance"]], onSuccess: (inv) => { toast.success(t("finance.invoiceIssued", { number: inv.number })); setInvoice(null); },
  });
  const b = q.data;
  return (
    <Drawer open={!!billId} onOpenChange={(v) => !v && onClose()} title={b ? t("finance.billN", { n: b.number }) : t("finance.bill")}
      description={b ? dateTime(b.created_at) : undefined}
      footer={b && <>
        <Button variant="secondary" onClick={() => printBillReceipt(b.id).catch((e) => toast.error(errorMessage(e)))}><Printer /> {t("common.print")}</Button>
        {can("finance", "create") && !b.invoice_number && b.status === "paid" &&
          <Button onClick={() => setInvoice({ customer_name: "", customer_tax_id: "" })}>{t("finance.issueInvoice")}</Button>}
      </>}>
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} /> : b && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={b.status} />
            {b.table_number && <Badge>{t("orders.tableN", { n: b.table_number })}</Badge>}
            {b.invoice_number && <Badge tone="info">{t("finance.invoiceNo")} {b.invoice_number}</Badge>}
          </div>
          <p className="text-xs text-muted">{t("finance.orders")}: {b.order_numbers.map((n) => orderNo(n)).join(", ")}</p>
          <div className="space-y-1.5">
            <KeyValue label={t("common.subtotal")} value={money(b.subtotal)} />
            {Number(b.discount_amount) > 0 && <KeyValue label={t("common.discount")} value={`−${money(b.discount_amount)}`} />}
            {Number(b.service_charge_amount) > 0 && <KeyValue label={t("reports.serviceCharges")} value={money(b.service_charge_amount)} />}
            {Number(b.tax_amount) > 0 && <KeyValue label={t("common.tax")} value={money(b.tax_amount)} />}
            {Number(b.delivery_fee) > 0 && <KeyValue label={t("common.deliveryFee")} value={money(b.delivery_fee)} />}
            <KeyValue label={t("common.total")} value={money(b.total)} strong className="border-t border-line pt-1.5" />
            <KeyValue label={t("common.paid")} value={money(b.paid_amount)} />
            {Number(b.refunded_amount) > 0 && <KeyValue label={t("finance.refunded")} value={money(b.refunded_amount)} />}
            <KeyValue label={t("common.balanceDue")} value={money(b.balance_due)} />
          </div>
          <section>
            <h3 className="mb-2 text-sm font-bold">{t("finance.payments")}</h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {b.payments.map((p) => (
                <li key={p.id} className="p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold">{p.method_name} {p.payer_label && <span className="font-normal text-muted">· {p.payer_label}</span>}</p>
                      <p className="text-xs text-muted">{dateTime(p.created_at)} · {p.received_by_name}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="num font-semibold">{money(p.amount)}</span>
                      {can("finance", "delete") && p.status === "completed" && p.refunds.reduce((n, r) => n + Number(r.amount), 0) < Number(p.amount) &&
                        <Button size="icon-sm" variant="ghost" aria-label={t("finance.refund")} onClick={() => setRefundFor(p)}><Undo2 /></Button>}
                    </div>
                  </div>
                  {p.refunds.map((r) => (
                    <p key={r.id} className="mt-1 text-xs text-danger-600">−{money(r.amount)} · {r.reason} · {r.created_by_name}</p>
                  ))}
                </li>
              ))}
              {b.payments.length === 0 && <li className="p-3 text-sm text-muted">—</li>}
            </ul>
          </section>
        </div>
      )}
      <RefundDialog payment={refundFor} onClose={() => setRefundFor(null)} />
      <Dialog open={!!invoice} onOpenChange={(v) => !v && setInvoice(null)} size="sm" title={t("finance.issueInvoice")}
        footer={<Button loading={issue.isPending} onClick={() => issue.mutate(undefined)}>{t("finance.issueInvoice")}</Button>}>
        {invoice && (
          <div className="space-y-3">
            <Field label={t("orders.customer")}>{(id) => <Input id={id} value={invoice.customer_name} onChange={(e) => setInvoice({ ...invoice, customer_name: e.target.value })} />}</Field>
            <Field label={t("finance.customerTaxId")}>{(id) => <Input id={id} value={invoice.customer_tax_id} onChange={(e) => setInvoice({ ...invoice, customer_tax_id: e.target.value })} />}</Field>
          </div>
        )}
      </Dialog>
    </Drawer>
  );
}

function BillsTab({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ status: "", from: "", to: "", search: "" });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["finance", "bills", f, page],
    queryFn: () => api.get<Page<Bill>>("/finance/bills/", { status: f.status, created_at__date__gte: f.from, created_at__date__lte: f.to, search: f.search, page }),
    placeholderData: (p) => p,
  });
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Input className="w-36" placeholder="#" aria-label={t("common.search")} value={f.search} onChange={(e) => { setF({ ...f, search: e.target.value }); setPage(1); }} />
        <Select className="w-auto" value={f.status} onChange={(e) => { setF({ ...f, status: e.target.value }); setPage(1); }} aria-label={t("common.status")}>
          <option value="">{t("orders.allStatuses")}</option>
          {["open", "partially_paid", "paid", "void"].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </Select>
        <DateRange from={f.from} to={f.to} onChange={(from, to) => { setF({ ...f, from, to }); setPage(1); }} />
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(b) => b.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={(b) => onOpen(b.id)}
        columns={[
          { key: "n", header: "#", cell: (b) => <span className="num font-semibold text-ink">{b.number}</span> },
          { key: "orders", header: t("finance.orders"), cell: (b) => <span className="num text-xs">{b.order_numbers.map((n) => orderNo(n)).join(", ")}</span> },
          { key: "table", header: t("orders.table"), cell: (b) => b.table_number ?? "—" },
          { key: "status", header: t("common.status"), cell: (b) => <StatusBadge status={b.status} /> },
          { key: "date", header: t("common.date"), cell: (b) => <span className="text-xs">{dateTime(b.created_at)}</span> },
          { key: "paid", header: t("common.paid"), align: "right", cell: (b) => <span className="num">{money(b.paid_amount)}</span> },
          { key: "total", header: t("common.total"), align: "right", cell: (b) => <span className="num font-semibold text-ink">{money(b.total)}</span> },
        ]} />
    </Card>
  );
}

function PaymentsTab({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ method: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const methods = useQuery({ queryKey: ["finance", "methods"], queryFn: () => api.get<PaymentMethod[]>("/finance/payment-methods/") });
  const q = useQuery({
    queryKey: ["finance", "payments", f, page],
    queryFn: () => api.get<Page<Payment>>("/finance/payments/", { method: f.method, created_at__date__gte: f.from, created_at__date__lte: f.to, page, ordering: "-created_at" }),
    placeholderData: (p) => p,
  });
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Select className="w-auto" value={f.method} onChange={(e) => { setF({ ...f, method: e.target.value }); setPage(1); }} aria-label={t("finance.method")}>
          <option value="">{t("common.all")}</option>
          {methods.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <DateRange from={f.from} to={f.to} onChange={(from, to) => { setF({ ...f, from, to }); setPage(1); }} />
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(p) => p.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={(p) => onOpen(p.bill)}
        columns={[
          { key: "date", header: t("common.date"), cell: (p) => <span className="text-xs">{dateTime(p.created_at)}</span> },
          { key: "bill", header: t("finance.bill"), cell: (p) => <span className="num">#{p.bill_number}</span> },
          { key: "method", header: t("finance.method"), cell: (p) => p.method_name },
          { key: "by", header: t("finance.receivedBy"), cell: (p) => p.received_by_name ?? "—" },
          { key: "status", header: t("common.status"), cell: (p) => <StatusBadge status={p.status} /> },
          { key: "amount", header: t("common.amount"), align: "right", cell: (p) => <span className="num font-semibold text-ink">{money(p.amount)}</span> },
        ]} />
    </Card>
  );
}

function InvoicesTab({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["finance", "invoices", search, page], queryFn: () => api.get<Page<Invoice>>("/finance/invoices/", { search, page }), placeholderData: (p) => p });
  return (
    <Card>
      <div className="border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(i) => i.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={(i) => onOpen(i.bill)}
        columns={[
          { key: "n", header: t("finance.invoiceNo"), cell: (i) => <span className="num font-semibold text-ink">{i.number}</span> },
          { key: "bill", header: t("finance.bill"), cell: (i) => <span className="num">#{i.bill_number}</span> },
          { key: "cust", header: t("orders.customer"), cell: (i) => i.customer_name || "—" },
          { key: "tax", header: t("finance.customerTaxId"), cell: (i) => i.customer_tax_id || "—" },
          { key: "date", header: t("common.date"), cell: (i) => <span className="text-xs">{dateTime(i.issued_at)}</span> },
        ]} />
    </Card>
  );
}

function ShiftsTab() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const q = useQuery({ queryKey: ["finance", "shifts", page], queryFn: () => api.get<Page<Shift>>("/pos/shifts/", { page }), placeholderData: (p) => p });
  const summary = useQuery({ queryKey: ["finance", "shift", selected], queryFn: () => api.get<Shift>(`/pos/shifts/${selected}/summary/`), enabled: !!selected });
  const sm = summary.data?.summary;
  return (
    <Card>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(s) => s.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={(s) => setSelected(s.id)}
        columns={[
          { key: "n", header: "#", cell: (s) => <span className="num font-semibold text-ink">{s.number}</span> },
          { key: "term", header: t("pos.terminal"), cell: (s) => `${s.terminal} · ${s.cash_account_name}` },
          { key: "status", header: t("common.status"), cell: (s) => <StatusBadge status={s.status} /> },
          { key: "opened", header: t("finance.opened"), cell: (s) => <span className="text-xs">{dateTime(s.opened_at)} · {s.opened_by_name}</span> },
          { key: "closed", header: t("finance.closedAt"), cell: (s) => <span className="text-xs">{s.closed_at ? `${dateTime(s.closed_at)} · ${s.closed_by_name}` : "—"}</span> },
          { key: "diff", header: t("pos.difference"), align: "right", cell: (s) => s.difference === null ? "—" :
            <span className={Number(s.difference) < 0 ? "num text-danger-600" : "num"}>{money(s.difference)}</span> },
        ]} />
      <Dialog open={!!selected} onOpenChange={(v) => !v && setSelected(null)} size="sm" title={t("pos.shiftSummary")}>
        {summary.isLoading ? <LoadingState /> : sm && (
          <div className="space-y-1.5">
            <KeyValue label={t("pos.openingBalance")} value={money(sm.opening_balance)} />
            <KeyValue label={t("pos.cashSales")} value={money(sm.cash_sales)} />
            <KeyValue label={t("pos.cashRefunds")} value={money(sm.cash_refunds)} />
            <KeyValue label={t("pos.cashIn")} value={money(sm.cash_in)} />
            <KeyValue label={t("pos.cashOut")} value={money(sm.cash_out)} />
            <KeyValue label={t("pos.expectedCash")} value={money(sm.expected_cash)} strong className="border-t border-line pt-1.5" />
            {sm.actual_cash !== null && <KeyValue label={t("pos.countedCash")} value={money(sm.actual_cash)} />}
            {sm.difference !== null && <KeyValue label={t("pos.difference")} value={money(sm.difference)} />}
            <div className="border-t border-line pt-1.5">
              {sm.payments_by_method.map((m) => <KeyValue key={m.method__name} label={m.method__name} value={money(m.total)} />)}
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  );
}

export default function FinancePage() {
  const { t } = useTranslation();
  const can = useCan();
  const [bill, setBill] = useState<number | null>(null);
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("finance.title")} />
      <Tabs defaultValue="bills">
        <TabsList>
          <TabsTrigger value="bills">{t("finance.bills")}</TabsTrigger>
          <TabsTrigger value="payments">{t("finance.payments")}</TabsTrigger>
          <TabsTrigger value="invoices">{t("finance.invoices")}</TabsTrigger>
          {can("pos") && <TabsTrigger value="shifts">{t("finance.shifts")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="bills"><BillsTab onOpen={setBill} /></TabsContent>
        <TabsContent value="payments"><PaymentsTab onOpen={setBill} /></TabsContent>
        <TabsContent value="invoices"><InvoicesTab onOpen={setBill} /></TabsContent>
        {can("pos") && <TabsContent value="shifts"><ShiftsTab /></TabsContent>}
      </Tabs>
      <BillDrawer billId={bill} onClose={() => setBill(null)} />
    </div>
  );
}
