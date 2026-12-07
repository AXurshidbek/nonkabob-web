import { useQuery } from "@tanstack/react-query";
import { Download, Pencil, Plus, QrCode, RefreshCw, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog, Drawer } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { KeyValue, PageHeader } from "@/components/ui/misc";
import { EmptyState, ErrorState, LoadingState, Spinner } from "@/components/ui/states";
import { api, fetchBlobUrl } from "@/lib/api";
import { dateTime, money } from "@/lib/format";
import type { DiningArea, Table } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/auth";
import { TranslationInputs, useAction } from "../shared/forms";

const KEYS = { tables: ["tables"], areas: ["tables", "areas"] };

const STATUS_STYLE: Record<Table["status"], string> = {
  available: "border-line bg-surface",
  occupied: "border-accent-600/40 bg-accent-50",
  reserved: "border-info-600/30 bg-info-50",
  cleaning: "border-warn-600/30 bg-warn-50",
};

function QrPreview({ table }: { table: Table }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const token = table.qr?.token;
  useEffect(() => {
    if (!token) return;
    let revoked = false;
    let objectUrl: string | null = null;
    fetchBlobUrl(`/tables/tables/${table.id}/qr.png/`).then((u) => {
      objectUrl = u;
      if (revoked) URL.revokeObjectURL(u); else setUrl(u);
    }).catch(setError);
    return () => { revoked = true; if (objectUrl) URL.revokeObjectURL(objectUrl); setUrl(null); };
  }, [table.id, token]);
  if (!table.qr) return <EmptyState icon={<QrCode />} title={t("tables.noQr")} />;
  if (error) return <ErrorState error={error} />;
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex size-56 items-center justify-center rounded-lg border border-line bg-white p-2">
        {url ? <img src={url} alt={`QR ${table.number}`} className="size-full" /> : <Spinner />}
      </div>
      <a href={table.qr.url} target="_blank" rel="noreferrer" className="max-w-full truncate text-xs text-brand-800 hover:underline">{table.qr.url}</a>
      {url && <Button variant="secondary" size="sm" asChild><a href={url} download={`table-${table.number}-qr.png`}><Download /> {t("tables.download")}</a></Button>}
    </div>
  );
}

function TableDrawer({ table, onClose, onEdit }: { table: Table | null; onClose: () => void; onEdit: (t: Table) => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const [confirm, setConfirm] = useState<"regen" | "revoke" | "close" | "delete" | null>(null);
  const opts = { invalidate: [KEYS.tables], onSuccess: () => setConfirm(null) };
  const status = useAction((s: string) => api.post(`/tables/tables/${table!.id}/status/`, { status: s }), { ...opts, success: t("common.saved") });
  const regen = useAction(() => api.post(`/tables/tables/${table!.id}/regenerate-qr/`), { ...opts, success: t("common.saved") });
  const revoke = useAction(() => api.post(`/tables/tables/${table!.id}/revoke-qr/`), { ...opts, success: t("common.saved") });
  const close = useAction(() => api.post(`/tables/tables/${table!.id}/close-session/`, { force: true }), { ...opts, success: t("common.saved") });
  const remove = useAction(() => api.delete(`/tables/tables/${table!.id}/`), { invalidate: [KEYS.tables], success: t("common.deleted"), onSuccess: onClose });
  if (!table) return null;
  const s = table.active_session;
  return (
    <Drawer open onOpenChange={(v) => !v && onClose()} title={t("orders.tableN", { n: table.number })} description={`${table.area_name} · ${table.seats} ${t("common.seats")}`}
      footer={can("tables", "update") && <>
        <Button variant="secondary" onClick={() => onEdit(table)}><Pencil /> {t("common.edit")}</Button>
        {can("tables", "delete") && <Button variant="danger-outline" onClick={() => setConfirm("delete")}><Trash2 /> {t("common.delete")}</Button>}
      </>}>
      <div className="space-y-6">
        <div className="flex items-center gap-2"><StatusBadge status={table.status} />{table.merged_into_number && <Badge>{t("tables.mergedInto", { n: table.merged_into_number })}</Badge>}</div>
        {s && (
          <section className="space-y-1.5 rounded-lg border border-line p-3">
            <KeyValue label={t("tables.openedAt")} value={dateTime(s.opened_at)} />
            <KeyValue label={t("tables.guests")} value={s.guests_count} />
            <KeyValue label={t("tables.activeOrders")} value={s.order_count} />
            <KeyValue label={t("tables.sessionTotal")} value={money(s.total)} strong />
            <KeyValue label={t("common.balanceDue")} value={money(s.balance_due)} />
            {can("tables", "delete") && <Button variant="danger-outline" size="sm" className="mt-2" onClick={() => setConfirm("close")}>{t("tables.forceClose")}</Button>}
          </section>
        )}
        {!s && can("tables", "update") && (
          <div className="flex flex-wrap gap-2">
            {table.status !== "available" && <Button size="sm" variant="secondary" loading={status.isPending} onClick={() => status.mutate("available")}>{t("tables.markAvailable")}</Button>}
            {table.status !== "cleaning" && <Button size="sm" variant="secondary" loading={status.isPending} onClick={() => status.mutate("cleaning")}>{t("tables.markCleaning")}</Button>}
            {table.status !== "reserved" && <Button size="sm" variant="secondary" loading={status.isPending} onClick={() => status.mutate("reserved")}>{t("tables.markReserved")}</Button>}
          </div>
        )}
        <section>
          <h3 className="mb-3 text-sm font-bold">{t("tables.qr")}</h3>
          <QrPreview table={table} />
          {can("tables", "update") && (
            <div className="mt-4 flex justify-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirm("regen")}><RefreshCw /> {t("tables.regenerate")}</Button>
              {table.qr && <Button size="sm" variant="danger-outline" onClick={() => setConfirm("revoke")}>{t("tables.revoke")}</Button>}
            </div>
          )}
        </section>
      </div>
      <ConfirmDialog open={confirm === "regen"} onOpenChange={() => setConfirm(null)} title={t("tables.regenerate")} description={t("tables.regenerateConfirm")}
        loading={regen.isPending} onConfirm={() => regen.mutate(undefined)} />
      <ConfirmDialog open={confirm === "revoke"} onOpenChange={() => setConfirm(null)} title={t("tables.revoke")} danger
        loading={revoke.isPending} onConfirm={() => revoke.mutate(undefined)} />
      <ConfirmDialog open={confirm === "close"} onOpenChange={() => setConfirm(null)} title={t("tables.forceClose")} danger
        loading={close.isPending} onConfirm={() => close.mutate(undefined)} />
      <ConfirmDialog open={confirm === "delete"} onOpenChange={() => setConfirm(null)} title={t("common.delete")} danger
        loading={remove.isPending} onConfirm={() => remove.mutate(undefined)} />
    </Drawer>
  );
}

function TableForm({ value, areas, onClose }: { value: Partial<Table> | null; areas: DiningArea[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Partial<Table>>({});
  useEffect(() => setForm(value ?? {}), [value]);
  const save = useAction(() => {
    const body = { area: form.area, number: form.number, seats: form.seats, sort_order: form.sort_order ?? 0, is_active: form.is_active ?? true };
    return form.id ? api.patch(`/tables/tables/${form.id}/`, body) : api.post("/tables/tables/", body);
  }, { invalidate: [KEYS.tables], success: t("common.saved"), onSuccess: onClose });
  return (
    <Dialog open={!!value} onOpenChange={(v) => !v && onClose()} size="sm" title={form.id ? t("orders.tableN", { n: form.number }) : t("tables.newTable")}
      footer={<Button type="submit" form="table-form" loading={save.isPending}>{t("common.save")}</Button>}>
      <form id="table-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label={t("tables.area")}>{(id) => (
          <Select id={id} required value={form.area ?? ""} onChange={(e) => setForm({ ...form, area: Number(e.target.value) })}>
            <option value="" disabled>{t("common.select")}</option>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        )}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("tables.number")}>{(id) => <Input id={id} required maxLength={20} value={form.number ?? ""} onChange={(e) => setForm({ ...form, number: e.target.value })} />}</Field>
          <Field label={t("common.seats")}>{(id) => <Input id={id} required type="number" min={1} value={form.seats ?? ""} onChange={(e) => setForm({ ...form, seats: Number(e.target.value) })} />}</Field>
          <Field label={t("common.sortOrder")}>{(id) => <Input id={id} type="number" value={form.sort_order ?? 0} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} />}</Field>
        </div>
        <label className="flex items-center justify-between text-sm">{t("common.active")}<Switch checked={form.is_active ?? true} onCheckedChange={(v) => setForm({ ...form, is_active: v })} /></label>
      </form>
    </Dialog>
  );
}

function AreasDialog({ open, onClose, areas }: { open: boolean; onClose: () => void; areas: DiningArea[] }) {
  const { t } = useTranslation();
  const [edit, setEdit] = useState<Partial<DiningArea> | null>(null);
  const save = useAction((a: Partial<DiningArea>) => {
    const body = { name: a.name, name_translations: a.name_translations ?? {}, sort_order: a.sort_order ?? 0, is_active: a.is_active ?? true };
    return a.id ? api.patch(`/tables/areas/${a.id}/`, body) : api.post("/tables/areas/", body);
  }, { invalidate: [KEYS.areas, KEYS.tables], success: t("common.saved"), onSuccess: () => setEdit(null) });
  const remove = useAction((a: DiningArea) => api.delete(`/tables/areas/${a.id}/`), { invalidate: [KEYS.areas], success: t("common.deleted") });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title={t("tables.areas")}>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {areas.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="font-semibold">{a.name} <span className="font-normal text-muted">· {a.table_count ?? 0}</span></span>
            <span className="flex gap-1">
              <Button variant="ghost" size="icon-sm" aria-label={t("common.edit")} onClick={() => setEdit(a)}><Pencil /></Button>
              <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={() => remove.mutate(a)}><Trash2 /></Button>
            </span>
          </li>
        ))}
      </ul>
      {edit ? (
        <form className="mt-4 space-y-3 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); save.mutate(edit); }}>
          <Field label={t("common.name")}>{(id) => <Input id={id} required value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
          <TranslationInputs value={edit.name_translations ?? {}} onChange={(v) => setEdit({ ...edit, name_translations: v })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEdit(null)}>{t("common.cancel")}</Button>
            <Button type="submit" loading={save.isPending}>{t("common.save")}</Button>
          </div>
        </form>
      ) : (
        <Button className="mt-4" variant="secondary" onClick={() => setEdit({ name: "", name_translations: {} })}><Plus /> {t("tables.newArea")}</Button>
      )}
    </Dialog>
  );
}

export default function TablesPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [area, setArea] = useState<number | "all">("all");
  const [selected, setSelected] = useState<number | null>(null);
  const [form, setForm] = useState<Partial<Table> | null>(null);
  const [areasOpen, setAreasOpen] = useState(false);
  const areas = useQuery({ queryKey: KEYS.areas, queryFn: () => api.get<DiningArea[]>("/tables/areas/") });
  const tables = useQuery({ queryKey: [...KEYS.tables, "list"], queryFn: () => api.get<Table[]>("/tables/tables/"), refetchInterval: 30_000 });
  const visible = (tables.data ?? []).filter((x) => area === "all" || x.area === area);
  const counts = (tables.data ?? []).reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.status]: (acc[x.status] ?? 0) + 1 }), {});
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("tables.title")} actions={can("tables", "create") && <>
        <Button variant="secondary" onClick={() => setAreasOpen(true)}>{t("tables.areas")}</Button>
        <Button onClick={() => setForm({ area: typeof area === "number" ? area : areas.data?.[0]?.id, seats: 4, is_active: true })}><Plus /> {t("tables.newTable")}</Button>
      </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[{ id: "all" as const, name: t("common.all") }, ...(areas.data ?? [])].map((a) => (
          <button key={a.id} onClick={() => setArea(a.id)} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold",
            area === a.id ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface text-ink-2")}>{a.name}</button>
        ))}
        <div className="ml-auto flex gap-3 text-xs text-muted">
          {(["available", "occupied", "reserved", "cleaning"] as const).map((s) => <span key={s}>{t(`status.${s}`)}: <b className="num text-ink">{counts[s] ?? 0}</b></span>)}
        </div>
      </div>
      {tables.isLoading ? <LoadingState /> : tables.error ? <ErrorState error={tables.error} onRetry={() => tables.refetch()} /> : visible.length === 0 ? (
        <Card><EmptyState title={t("common.noResults")} /></Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {visible.map((x) => (
            <button key={x.id} onClick={() => setSelected(x.id)} className={cn("rounded-lg border p-3 text-left shadow-card transition hover:shadow-pop", STATUS_STYLE[x.status], !x.is_active && "opacity-50")}>
              <div className="flex items-start justify-between">
                <span className="num text-2xl font-bold text-ink">{x.number}</span>
                {x.qr ? <QrCode className="size-4 text-muted" /> : <QrCode className="size-4 text-danger-600" />}
              </div>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted"><Users className="size-3" /> {x.seats} · {x.area_name}</p>
              <div className="mt-2 flex items-center justify-between gap-1">
                <StatusBadge status={x.status} />
                {x.active_session && <span className="num text-xs font-semibold">{money(x.active_session.total)}</span>}
              </div>
            </button>
          ))}
        </div>
      )}
      <TableDrawer table={tables.data?.find((x) => x.id === selected) ?? null} onClose={() => setSelected(null)} onEdit={(x) => setForm(x)} />
      <TableForm value={form} areas={areas.data ?? []} onClose={() => setForm(null)} />
      <AreasDialog open={areasOpen} onClose={() => setAreasOpen(false)} areas={areas.data ?? []} />
    </div>
  );
}
