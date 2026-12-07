import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, Drawer } from "@/components/ui/dialog";
import { DateInput, Field, Input, Select, Textarea } from "@/components/ui/input";
import { KeyValue, PageHeader, Segmented } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Page } from "@/lib/api";
import { dateTime, money, qty } from "@/lib/format";
import { useCan } from "@/stores/auth";
import { TranslationInputs, orNull, useAction } from "../shared/forms";

const UNITS = ["kg", "g", "l", "ml", "pcs"];
const KINDS = ["purchase", "consumption", "consumption_reversal", "adjustment", "waste", "transfer_in", "transfer_out"] as const;

interface Ingredient { id: number; name: string; name_translations: Record<string, string>; unit: string; cost_per_unit: string;
  low_stock_threshold: string; is_active: boolean; on_hand: string; is_low: boolean }
interface Warehouse { id: number; name: string; is_active: boolean }
interface StockRow { id: number; warehouse: number; warehouse_name: string; ingredient: number; ingredient_name: string; unit: string;
  quantity: string; low_stock_threshold: string; updated_at: string }
interface Movement { id: number; warehouse_name: string; ingredient_name: string; unit: string; kind: string; quantity: string;
  balance_after: string; unit_cost: string | null; order_number: number | null; expiry_date: string | null; note: string;
  created_by_name: string | null; created_at: string }
interface Supplier { id: number; name: string; contact_name: string; phone: string; email: string; address: string; tax_id: string; is_active: boolean }
interface PurchaseLine { id?: number; ingredient: number; ingredient_name?: string; unit?: string; quantity: string; unit_cost: string;
  expiry_date: string | null; line_total?: string }
interface Purchase { id: number; number: number; supplier: number; supplier_name: string; warehouse: number; warehouse_name: string;
  status: string; expected_at: string | null; received_at: string | null; total: string; note: string; items: PurchaseLine[]; created_at: string }

const useWarehouses = () => useQuery({ queryKey: ["inventory", "warehouses"], queryFn: () => api.get<Warehouse[]>("/inventory/warehouses/") });
const useIngredientOptions = () => useQuery({ queryKey: ["inventory", "ingredients", "options"],
  queryFn: () => api.get<Page<Ingredient>>("/inventory/ingredients/", { page_size: 200, is_active: true }) });

function AdjustDialog({ open, onClose, preset }: { open: boolean; onClose: () => void; preset?: { ingredient?: number; warehouse?: number } }) {
  const { t } = useTranslation();
  const warehouses = useWarehouses();
  const ingredients = useIngredientOptions();
  const [mode, setMode] = useState<"adjustment" | "waste" | "transfer">("adjustment");
  const [f, setF] = useState({ warehouse: 0, target: 0, ingredient: 0, quantity: "", note: "" });
  useEffect(() => {
    if (open) setF({ warehouse: preset?.warehouse ?? warehouses.data?.[0]?.id ?? 0, target: 0, ingredient: preset?.ingredient ?? 0, quantity: "", note: "" });
  }, [open, preset, warehouses.data]);
  const save = useAction(() => {
    if (mode === "transfer") {
      return api.post("/inventory/stock/transfer/", { source: f.warehouse, target: f.target, ingredient: f.ingredient, quantity: f.quantity, note: f.note });
    }
    const q = mode === "waste" ? `-${Math.abs(Number(f.quantity))}` : f.quantity;
    return api.post("/inventory/stock/adjust/", { warehouse: f.warehouse, ingredient: f.ingredient, quantity: q, kind: mode, note: f.note });
  }, { invalidate: [["inventory"]], success: t("common.saved"), onSuccess: onClose });
  const unit = ingredients.data?.results.find((i) => i.id === f.ingredient)?.unit ?? "";
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} size="sm" title={t("inventory.adjust")}
      footer={<Button type="submit" form="adjust-form" loading={save.isPending}>{t("common.save")}</Button>}>
      <form id="adjust-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Segmented value={mode} onChange={setMode} size="sm" options={[
          { value: "adjustment", label: t("inventory.adjustment") }, { value: "waste", label: t("inventory.waste") },
          { value: "transfer", label: t("inventory.kinds.transfer_out") }]} />
        <Field label={t("inventory.ingredients")}>{(id) => (
          <Select id={id} required value={f.ingredient || ""} onChange={(e) => setF({ ...f, ingredient: Number(e.target.value) })}>
            <option value="" disabled>{t("common.select")}</option>
            {ingredients.data?.results.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </Select>
        )}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.warehouse")}>{(id) => (
            <Select id={id} value={f.warehouse} onChange={(e) => setF({ ...f, warehouse: Number(e.target.value) })}>
              {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          )}</Field>
          {mode === "transfer" && (
            <Field label="→">{(id) => (
              <Select id={id} required value={f.target || ""} onChange={(e) => setF({ ...f, target: Number(e.target.value) })}>
                <option value="" disabled>{t("common.select")}</option>
                {warehouses.data?.filter((w) => w.id !== f.warehouse).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            )}</Field>
          )}
        </div>
        <Field label={`${t("common.quantity")} ${unit && `(${unit})`}`} hint={mode === "adjustment" ? "+ / −" : undefined}>{(id) => (
          <Input id={id} required type="number" step="any" min={mode === "adjustment" ? undefined : "0.001"} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        )}</Field>
        <Field label={t("common.note")}>{(id) => <Textarea id={id} required={mode !== "transfer"} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
      </form>
    </Dialog>
  );
}

function IngredientsTab() {
  const { t } = useTranslation();
  const can = useCan();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [ordering, setOrdering] = useState("name");
  const [edit, setEdit] = useState<Partial<Ingredient> | null>(null);
  const [adjust, setAdjust] = useState<{ ingredient?: number } | null>(null);
  const q = useQuery({ queryKey: ["inventory", "ingredients", search, page, ordering],
    queryFn: () => api.get<Page<Ingredient>>("/inventory/ingredients/", { search, page, ordering }), placeholderData: (p) => p });
  const save = useAction(() => {
    const body = { name: edit!.name, name_translations: edit!.name_translations ?? {}, unit: edit!.unit, cost_per_unit: edit!.cost_per_unit || "0",
      low_stock_threshold: edit!.low_stock_threshold || "0", is_active: edit!.is_active ?? true };
    return edit!.id ? api.patch(`/inventory/ingredients/${edit!.id}/`, body) : api.post("/inventory/ingredients/", body);
  }, { invalidate: [["inventory"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <div className="ml-auto flex gap-2">
          {can("inventory", "update") && <Button variant="secondary" onClick={() => setAdjust({})}><SlidersHorizontal /> {t("inventory.adjust")}</Button>}
          {can("inventory", "create") && <Button onClick={() => setEdit({ unit: "kg", is_active: true, name_translations: {} })}><Plus /> {t("inventory.newIngredient")}</Button>}
        </div>
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(i) => i.id} page={page} total={q.data?.count} onPageChange={setPage}
        ordering={ordering} onOrderingChange={setOrdering} onRowClick={can("inventory", "update") ? setEdit : undefined}
        columns={[
          { key: "name", header: t("common.name"), sortField: "name", cell: (i) => <span className="font-semibold text-ink">{i.name}{!i.is_active && <Badge className="ml-2">{t("common.inactive")}</Badge>}</span> },
          { key: "unit", header: t("common.unit"), cell: (i) => i.unit },
          { key: "onhand", header: t("inventory.onHand"), sortField: "on_hand_total", align: "right", cell: (i) => (
            <span className="inline-flex items-center gap-2"><span className="num">{qty(i.on_hand)}</span>{i.is_low && <Badge tone="danger">{t("inventory.low")}</Badge>}</span>
          ) },
          { key: "min", header: t("inventory.threshold"), align: "right", cell: (i) => <span className="num">{qty(i.low_stock_threshold)}</span> },
          { key: "cost", header: t("inventory.costPerUnit"), align: "right", cell: (i) => <span className="num">{money(i.cost_per_unit)}</span> },
          { key: "x", header: "", align: "right", cell: (i) => can("inventory", "update") && (
            <Button size="xs" variant="secondary" onClick={(e) => { e.stopPropagation(); setAdjust({ ingredient: i.id }); }}>{t("inventory.adjust")}</Button>
          ) },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={edit?.id ? edit.name : t("inventory.newIngredient")}
        footer={<Button type="submit" form="ing-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="ing-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
            <Field label={t("common.name")}>{(id) => <Input id={id} required value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <TranslationInputs value={edit.name_translations ?? {}} onChange={(v) => setEdit({ ...edit, name_translations: v })} />
            <div className="grid grid-cols-3 gap-3">
              <Field label={t("common.unit")}>{(id) => <Select id={id} value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select>}</Field>
              <Field label={t("inventory.costPerUnit")}>{(id) => <Input id={id} type="number" step="any" min="0" value={edit.cost_per_unit ?? ""} onChange={(e) => setEdit({ ...edit, cost_per_unit: e.target.value })} />}</Field>
              <Field label={t("inventory.threshold")}>{(id) => <Input id={id} type="number" step="any" min="0" value={edit.low_stock_threshold ?? ""} onChange={(e) => setEdit({ ...edit, low_stock_threshold: e.target.value })} />}</Field>
            </div>
            <label className="flex items-center justify-between text-sm">{t("common.active")}<Switch checked={edit.is_active ?? true} onCheckedChange={(v) => setEdit({ ...edit, is_active: v })} /></label>
          </form>
        )}
      </Dialog>
      <AdjustDialog open={!!adjust} preset={adjust ?? undefined} onClose={() => setAdjust(null)} />
    </Card>
  );
}

function StockTab() {
  const { t } = useTranslation();
  const can = useCan();
  const warehouses = useWarehouses();
  const [warehouse, setWarehouse] = useState("");
  const [view, setView] = useState<"all" | "low" | "expiring">("all");
  const [page, setPage] = useState(1);
  const [adjust, setAdjust] = useState<{ ingredient?: number; warehouse?: number } | null>(null);
  const stock = useQuery({ queryKey: ["inventory", "stock", warehouse, page], queryFn: () => api.get<Page<StockRow>>("/inventory/stock/", { warehouse, page }), enabled: view === "all", placeholderData: (p) => p });
  const low = useQuery({ queryKey: ["inventory", "low"], queryFn: () => api.get<StockRow[]>("/inventory/stock/low/"), enabled: view === "low" });
  const expiring = useQuery({ queryKey: ["inventory", "expiring"], queryFn: () => api.get<Movement[]>("/inventory/stock/expiring/", { days: 14 }), enabled: view === "expiring" });
  const stockColumns = [
    { key: "ing", header: t("inventory.ingredients"), cell: (s: StockRow) => <span className="font-semibold text-ink">{s.ingredient_name}</span> },
    { key: "wh", header: t("inventory.warehouse"), cell: (s: StockRow) => s.warehouse_name },
    { key: "q", header: t("inventory.onHand"), align: "right" as const, cell: (s: StockRow) => (
      <span className={Number(s.quantity) <= Number(s.low_stock_threshold) ? "num font-semibold text-danger-600" : "num"}>{qty(s.quantity)} {s.unit}</span>
    ) },
    { key: "min", header: t("inventory.threshold"), align: "right" as const, cell: (s: StockRow) => <span className="num">{qty(s.low_stock_threshold)}</span> },
    { key: "upd", header: t("common.date"), cell: (s: StockRow) => <span className="text-xs">{dateTime(s.updated_at)}</span> },
    { key: "x", header: "", align: "right" as const, cell: (s: StockRow) => can("inventory", "update") && (
      <Button size="icon-sm" variant="ghost" aria-label={t("inventory.adjust")} onClick={() => setAdjust({ ingredient: s.ingredient, warehouse: s.warehouse })}><ArrowLeftRight /></Button>
    ) },
  ];
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <Segmented size="sm" value={view} onChange={setView} options={[{ value: "all", label: t("common.all") }, { value: "low", label: t("inventory.low") }, { value: "expiring", label: t("inventory.expiring") }]} />
        {view === "all" && (
          <Select className="w-auto" value={warehouse} onChange={(e) => { setWarehouse(e.target.value); setPage(1); }} aria-label={t("inventory.warehouse")}>
            <option value="">{t("common.all")}</option>
            {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        )}
      </div>
      {view === "all" && <DataTable rows={stock.data?.results} isLoading={stock.isLoading} error={stock.error} rowKey={(s) => s.id} page={page} total={stock.data?.count} onPageChange={setPage} columns={stockColumns} />}
      {view === "low" && <DataTable rows={low.data} isLoading={low.isLoading} error={low.error} rowKey={(s) => s.id} columns={stockColumns} />}
      {view === "expiring" && (
        <DataTable rows={expiring.data} isLoading={expiring.isLoading} error={expiring.error} rowKey={(m) => m.id} columns={[
          { key: "ing", header: t("inventory.ingredients"), cell: (m) => <span className="font-semibold text-ink">{m.ingredient_name}</span> },
          { key: "wh", header: t("inventory.warehouse"), cell: (m) => m.warehouse_name },
          { key: "q", header: t("common.quantity"), align: "right", cell: (m) => <span className="num">{qty(m.quantity)} {m.unit}</span> },
          { key: "exp", header: t("inventory.expiry"), cell: (m) => {
            const past = m.expiry_date! < new Date().toISOString().slice(0, 10);
            return <Badge tone={past ? "danger" : "warn"}>{m.expiry_date}</Badge>;
          } },
        ]} />
      )}
      <AdjustDialog open={!!adjust} preset={adjust ?? undefined} onClose={() => setAdjust(null)} />
    </Card>
  );
}

function MovementsTab() {
  const { t } = useTranslation();
  const [f, setF] = useState({ kind: "", from: "", to: "", search: "" });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["inventory", "movements", f, page],
    queryFn: () => api.get<Page<Movement>>("/inventory/movements/", { kind: f.kind, created_at__date__gte: f.from, created_at__date__lte: f.to, search: f.search, page, ordering: "-created_at" }),
    placeholderData: (p) => p,
  });
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={f.search} onChange={(e) => { setF({ ...f, search: e.target.value }); setPage(1); }} />
        <Select className="w-auto" value={f.kind} onChange={(e) => { setF({ ...f, kind: e.target.value }); setPage(1); }} aria-label={t("inventory.kind")}>
          <option value="">{t("common.all")}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`inventory.kinds.${k}`)}</option>)}
        </Select>
        <DateInput value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label={t("common.from")} />
        <DateInput value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label={t("common.to")} />
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(m) => m.id} page={page} total={q.data?.count} onPageChange={setPage} dense
        columns={[
          { key: "date", header: t("common.date"), cell: (m) => <span className="text-xs whitespace-nowrap">{dateTime(m.created_at)}</span> },
          { key: "ing", header: t("inventory.ingredients"), cell: (m) => <span className="font-semibold text-ink">{m.ingredient_name}</span> },
          { key: "kind", header: t("inventory.kind"), cell: (m) => t(`inventory.kinds.${m.kind as (typeof KINDS)[number]}`, { defaultValue: m.kind }) },
          { key: "q", header: t("common.quantity"), align: "right", cell: (m) => (
            <span className={Number(m.quantity) < 0 ? "num text-danger-600" : "num text-ok-600"}>{Number(m.quantity) > 0 ? "+" : ""}{qty(m.quantity)} {m.unit}</span>
          ) },
          { key: "bal", header: t("inventory.balanceAfter"), align: "right", cell: (m) => <span className="num">{qty(m.balance_after)}</span> },
          { key: "wh", header: t("inventory.warehouse"), cell: (m) => m.warehouse_name },
          { key: "note", header: t("common.note"), cell: (m) => <span className="line-clamp-1 text-xs">{m.order_number ? `#${m.order_number} ` : ""}{m.note}</span> },
          { key: "by", header: t("settings.user"), cell: (m) => <span className="text-xs">{m.created_by_name ?? "—"}</span> },
        ]} />
    </Card>
  );
}

function SuppliersTab() {
  const { t } = useTranslation();
  const can = useCan();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Partial<Supplier> | null>(null);
  const q = useQuery({ queryKey: ["inventory", "suppliers", search, page], queryFn: () => api.get<Page<Supplier>>("/inventory/suppliers/", { search, page }), placeholderData: (p) => p });
  const save = useAction(() => edit!.id ? api.patch(`/inventory/suppliers/${edit!.id}/`, edit) : api.post("/inventory/suppliers/", edit),
    { invalidate: [["inventory", "suppliers"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  const fields: [keyof Supplier, string, string?][] = [["name", "common.name"], ["contact_name", "inventory.contact"], ["phone", "common.phone", "tel"],
    ["email", "common.email", "email"], ["tax_id", "inventory.taxId"], ["address", "common.address"]];
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        {can("suppliers", "create") && <Button className="ml-auto" onClick={() => setEdit({ is_active: true })}><Plus /> {t("inventory.newSupplier")}</Button>}
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(s) => s.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={can("suppliers", "update") ? setEdit : undefined}
        columns={[
          { key: "name", header: t("common.name"), cell: (s) => <span className="font-semibold text-ink">{s.name}</span> },
          { key: "contact", header: t("inventory.contact"), cell: (s) => s.contact_name || "—" },
          { key: "phone", header: t("common.phone"), cell: (s) => s.phone || "—" },
          { key: "tax", header: t("inventory.taxId"), cell: (s) => s.tax_id || "—" },
          { key: "st", header: t("common.status"), cell: (s) => <Badge tone={s.is_active ? "ok" : "neutral"}>{s.is_active ? t("common.active") : t("common.inactive")}</Badge> },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={edit?.id ? edit.name : t("inventory.newSupplier")}
        footer={<Button type="submit" form="sup-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="sup-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
            {fields.map(([k, label, type]) => (
              <Field key={k} label={t(label as "common.name")}>{(id) => (
                <Input id={id} type={type ?? "text"} required={k === "name"} value={String(edit[k] ?? "")} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
              )}</Field>
            ))}
            <label className="flex items-center justify-between text-sm sm:col-span-2">{t("common.active")}<Switch checked={edit.is_active ?? true} onCheckedChange={(v) => setEdit({ ...edit, is_active: v })} /></label>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function PurchaseDrawer({ purchase, onClose }: { purchase: Partial<Purchase> | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const warehouses = useWarehouses();
  const ingredients = useIngredientOptions();
  const suppliers = useQuery({ queryKey: ["inventory", "suppliers", "options"], queryFn: () => api.get<Page<Supplier>>("/inventory/suppliers/", { page_size: 200, is_active: true }) });
  const [f, setF] = useState<Partial<Purchase>>({});
  useEffect(() => setF(purchase ? { items: [], ...purchase } : {}), [purchase]);
  const editable = !f.id || f.status === "draft" || f.status === "ordered";
  const opts = { invalidate: [["inventory"]], onSuccess: onClose };
  const save = useAction(() => {
    const body = { supplier: f.supplier, warehouse: f.warehouse, expected_at: f.expected_at ? orNull(f.expected_at) : null, note: f.note ?? "",
      items: (f.items ?? []).map((i) => ({ ingredient: i.ingredient, quantity: i.quantity, unit_cost: i.unit_cost, expiry_date: i.expiry_date || null })) };
    return f.id ? api.patch(`/inventory/purchases/${f.id}/`, body) : api.post("/inventory/purchases/", body);
  }, { ...opts, success: t("common.saved") });
  const act = useAction((a: "receive" | "mark-ordered" | "cancel") => api.post(`/inventory/purchases/${f.id}/${a}/`), { ...opts, success: t("common.saved") });
  const setLine = (i: number, p: Partial<PurchaseLine>) => setF({ ...f, items: f.items!.map((l, idx) => idx === i ? { ...l, ...p } : l) });
  const total = (f.items ?? []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_cost || 0), 0);
  return (
    <Drawer open={!!purchase} onOpenChange={(v) => !v && onClose()} width="sm:max-w-2xl"
      title={f.id ? `${t("inventory.purchases")} #${f.number}` : t("inventory.newPurchase")} description={f.id ? f.supplier_name : undefined}
      footer={<>
        {f.id && f.status === "draft" && can("suppliers", "update") && <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate("mark-ordered")}>{t("inventory.markOrdered")}</Button>}
        {f.id && editable && can("suppliers", "update") && <Button variant="danger-outline" loading={act.isPending} onClick={() => act.mutate("cancel")}>{t("common.cancel")}</Button>}
        {f.id && editable && can("suppliers", "update") && <Button variant="success" loading={act.isPending} onClick={() => act.mutate("receive")}>{t("inventory.receive")}</Button>}
        {editable && can("suppliers", f.id ? "update" : "create") && <Button type="submit" form="po-form" loading={save.isPending}>{t("common.save")}</Button>}
      </>}>
      <form id="po-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        {f.status && <StatusBadge status={f.status} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("inventory.supplier")}>{(id) => (
            <Select id={id} required disabled={!editable} value={f.supplier ?? ""} onChange={(e) => setF({ ...f, supplier: Number(e.target.value) })}>
              <option value="" disabled>{t("common.select")}</option>
              {suppliers.data?.results.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}</Field>
          <Field label={t("inventory.warehouse")}>{(id) => (
            <Select id={id} required disabled={!editable} value={f.warehouse ?? ""} onChange={(e) => setF({ ...f, warehouse: Number(e.target.value) })}>
              <option value="" disabled>{t("common.select")}</option>
              {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          )}</Field>
          <Field label={t("inventory.expectedAt")}>{(id) => <Input id={id} type="date" disabled={!editable} value={f.expected_at ?? ""} onChange={(e) => setF({ ...f, expected_at: e.target.value })} />}</Field>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_6rem_7rem_9rem_auto] gap-2 text-xs font-semibold text-muted">
            <span>{t("inventory.ingredients")}</span><span>{t("common.quantity")}</span><span>{t("inventory.costPerUnit")}</span><span>{t("inventory.expiry")}</span><span />
          </div>
          {(f.items ?? []).map((l, i) => (
            <div key={l.id ?? `n${i}`} className="grid grid-cols-[1fr_6rem_7rem_9rem_auto] items-center gap-2">
              <Select aria-label={t("inventory.ingredients")} required disabled={!editable} value={l.ingredient || ""} onChange={(e) => {
                const ing = ingredients.data?.results.find((x) => x.id === Number(e.target.value));
                setLine(i, { ingredient: Number(e.target.value), unit_cost: l.unit_cost || ing?.cost_per_unit || "" });
              }}>
                <option value="" disabled>{t("common.select")}</option>
                {ingredients.data?.results.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}
              </Select>
              <Input aria-label={t("common.quantity")} required disabled={!editable} type="number" step="any" min="0.001" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
              <Input aria-label={t("inventory.costPerUnit")} required disabled={!editable} type="number" step="any" min="0" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
              <Input aria-label={t("inventory.expiry")} disabled={!editable} type="date" value={l.expiry_date ?? ""} onChange={(e) => setLine(i, { expiry_date: e.target.value })} />
              {editable ? <Button type="button" variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={() => setF({ ...f, items: f.items!.filter((_, idx) => idx !== i) })}><Trash2 /></Button> : <span />}
            </div>
          ))}
          {editable && <Button type="button" size="sm" variant="secondary" onClick={() => setF({ ...f, items: [...(f.items ?? []), { ingredient: 0, quantity: "", unit_cost: "", expiry_date: null }] })}><Plus /> {t("inventory.addLine")}</Button>}
        </div>
        <Field label={t("common.note")}>{(id) => <Textarea id={id} disabled={!editable} value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
        <KeyValue label={t("common.total")} value={money(total)} strong className="border-t border-line pt-2" />
      </form>
    </Drawer>
  );
}

function PurchasesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Partial<Purchase> | null>(null);
  const q = useQuery({ queryKey: ["inventory", "purchases", status, page], queryFn: () => api.get<Page<Purchase>>("/inventory/purchases/", { status, page, ordering: "-created_at" }), placeholderData: (p) => p });
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Select className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t("common.status")}>
          <option value="">{t("orders.allStatuses")}</option>
          {["draft", "ordered", "received", "cancelled"].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </Select>
        {can("suppliers", "create") && <Button className="ml-auto" onClick={() => setOpen({ items: [] })}><Plus /> {t("inventory.newPurchase")}</Button>}
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(p) => p.id} page={page} total={q.data?.count} onPageChange={setPage} onRowClick={setOpen}
        columns={[
          { key: "n", header: "#", cell: (p) => <span className="num font-semibold text-ink">{p.number}</span> },
          { key: "sup", header: t("inventory.supplier"), cell: (p) => p.supplier_name },
          { key: "wh", header: t("inventory.warehouse"), cell: (p) => p.warehouse_name },
          { key: "st", header: t("common.status"), cell: (p) => <StatusBadge status={p.status} /> },
          { key: "exp", header: t("inventory.expectedAt"), cell: (p) => p.expected_at ?? "—" },
          { key: "lines", header: t("common.items"), cell: (p) => p.items.length },
          { key: "total", header: t("common.total"), align: "right", cell: (p) => <span className="num font-semibold text-ink">{money(p.total)}</span> },
        ]} />
      <PurchaseDrawer purchase={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

export default function InventoryPage() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("inventory.title")} />
      <Tabs defaultValue="ingredients">
        <TabsList>
          <TabsTrigger value="ingredients">{t("inventory.ingredients")}</TabsTrigger>
          <TabsTrigger value="stock">{t("inventory.stock")}</TabsTrigger>
          <TabsTrigger value="movements">{t("inventory.movements")}</TabsTrigger>
          {can("suppliers") && <TabsTrigger value="purchases">{t("inventory.purchases")}</TabsTrigger>}
          {can("suppliers") && <TabsTrigger value="suppliers">{t("inventory.suppliers")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="ingredients"><IngredientsTab /></TabsContent>
        <TabsContent value="stock"><StockTab /></TabsContent>
        <TabsContent value="movements"><MovementsTab /></TabsContent>
        {can("suppliers") && <TabsContent value="purchases"><PurchasesTab /></TabsContent>}
        {can("suppliers") && <TabsContent value="suppliers"><SuppliersTab /></TabsContent>}
      </Tabs>
    </div>
  );
}
