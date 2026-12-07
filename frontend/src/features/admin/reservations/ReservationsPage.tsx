import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { DateInput, Field, Input, Select, Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { EmptyState } from "@/components/ui/states";
import { api, type Page } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { Table } from "@/lib/types";
import { todayISO } from "@/lib/utils";
import { useCan } from "@/stores/auth";
import { useAction } from "../shared/forms";

interface Reservation { id: number; table: number | null; table_number: string | null; customer_name: string; customer_phone: string;
  party_size: number; reserved_for: string; duration_minutes: number; status: string; note: string; created_at: string }

const STATUSES = ["pending", "confirmed", "seated", "cancelled", "no_show"];

function toLocalInput(iso: string) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function ReservationsPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [date, setDate] = useState(todayISO());
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Partial<Reservation> | null>(null);
  const [form, setForm] = useState<Partial<Reservation>>({});
  useEffect(() => setForm(edit ? { ...edit, reserved_for: edit.reserved_for ? toLocalInput(edit.reserved_for) : "" } : {}), [edit]);
  const q = useQuery({
    queryKey: ["reservations", date, status, page],
    queryFn: () => api.get<Page<Reservation>>("/reservations/", { reserved_for__date: date, status, page, ordering: "reserved_for" }),
    placeholderData: (p) => p,
  });
  const tables = useQuery({ queryKey: ["tables", "list"], queryFn: () => api.get<Table[]>("/tables/tables/"), enabled: can("tables") });
  const save = useAction(() => {
    const body = { ...form, reserved_for: form.reserved_for ? new Date(form.reserved_for).toISOString() : null, table: form.table || null };
    return form.id ? api.patch(`/reservations/${form.id}/`, body) : api.post("/reservations/", body);
  }, { invalidate: [["reservations"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("reservations.title")} actions={can("reservations", "create") &&
        <Button onClick={() => setEdit({ party_size: 2, duration_minutes: 90, status: "confirmed", reserved_for: new Date(`${date}T19:00`).toISOString() })}><Plus /> {t("reservations.newReservation")}</Button>} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <DateInput value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} aria-label={t("common.date")} />
          <Select className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t("common.status")}>
            <option value="">{t("orders.allStatuses")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </Select>
        </div>
        <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(r) => r.id} page={page} total={q.data?.count} onPageChange={setPage}
          onRowClick={can("reservations", "update") ? setEdit : undefined}
          empty={<EmptyState title={t("reservations.noReservations")} />}
          columns={[
            { key: "when", header: t("reservations.reservedFor"), cell: (r) => <span className="num font-semibold text-ink">{dateTime(r.reserved_for)}</span> },
            { key: "who", header: t("orders.customer"), cell: (r) => <div><p className="font-semibold text-ink">{r.customer_name}</p><p className="text-xs">{r.customer_phone}</p></div> },
            { key: "party", header: t("reservations.partySize"), cell: (r) => r.party_size },
            { key: "table", header: t("orders.table"), cell: (r) => r.table_number ?? "—" },
            { key: "status", header: t("common.status"), cell: (r) => <StatusBadge status={r.status} /> },
            { key: "note", header: t("common.note"), cell: (r) => <span className="line-clamp-1 text-xs">{r.note}</span> },
          ]} />
      </Card>
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={form.id ? form.customer_name : t("reservations.newReservation")}
        footer={<Button type="submit" form="res-form" loading={save.isPending}>{t("common.save")}</Button>}>
        <form id="res-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          <Field label={t("common.name")}>{(id) => <Input id={id} required value={form.customer_name ?? ""} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} />}</Field>
          <Field label={t("common.phone")}>{(id) => <Input id={id} required type="tel" value={form.customer_phone ?? ""} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />}</Field>
          <Field label={t("reservations.reservedFor")}>{(id) => <Input id={id} required type="datetime-local" value={form.reserved_for ?? ""} onChange={(e) => setForm({ ...form, reserved_for: e.target.value })} />}</Field>
          <Field label={t("reservations.partySize")}>{(id) => <Input id={id} required type="number" min={1} value={form.party_size ?? ""} onChange={(e) => setForm({ ...form, party_size: Number(e.target.value) })} />}</Field>
          <Field label={t("reservations.duration")}>{(id) => <Input id={id} type="number" min={15} step={15} value={form.duration_minutes ?? 90} onChange={(e) => setForm({ ...form, duration_minutes: Number(e.target.value) })} />}</Field>
          <Field label={t("orders.table")}>{(id) => (
            <Select id={id} value={form.table ?? ""} onChange={(e) => setForm({ ...form, table: e.target.value ? Number(e.target.value) : null })}>
              <option value="">—</option>
              {tables.data?.filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.number} · {x.area_name} ({x.seats})</option>)}
            </Select>
          )}</Field>
          <Field label={t("common.status")}>{(id) => (
            <Select id={id} value={form.status ?? "confirmed"} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
            </Select>
          )}</Field>
          <Field label={t("common.note")} className="sm:col-span-2">{(id) => <Textarea id={id} value={form.note ?? ""} onChange={(e) => setForm({ ...form, note: e.target.value })} />}</Field>
        </form>
      </Dialog>
    </div>
  );
}
