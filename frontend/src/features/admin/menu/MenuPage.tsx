import { useQuery } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { CategoryIcon, DishImage, PageHeader } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LANGUAGES } from "@/i18n";
import { api, type Page } from "@/lib/api";
import { money } from "@/lib/format";
import type { Station } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/auth";
import { TranslationInputs, useAction } from "../shared/forms";

const STATIONS: Station[] = ["main", "grill", "bar", "dessert"];
const ICONS = ["soup", "flame", "cooking-pot", "salad", "cup-soda", "cake-slice"];

interface AdminCategory { id: number; name: string; translations: Record<string, string>; icon: string; image: string | null;
  sort_order: number; is_active: boolean; default_station: Station; product_count?: number }
interface AdminAddon { id: number; name: string; name_translations: Record<string, string>; price: string; is_available: boolean }
interface AdminVariant { id?: number; name: string; name_translations: Record<string, string>; price_delta: string; is_default: boolean;
  is_available: boolean; sort_order: number }
interface AdminProduct {
  id: number; category: number; category_name: string; name: string; description: string;
  translations: Record<string, { name: string; description: string }>; sku: string; shortcut_code: string; price: string;
  discount_percent: string; effective_price: string; image: string | null; station: Station; prep_minutes: number;
  is_available: boolean; is_active: boolean; is_featured: boolean; show_on_website: boolean; show_on_qr: boolean;
  sort_order: number; variants: AdminVariant[]; addon_ids: number[];
}
interface RecipeLine { variant: number | null; ingredient: number; quantity: string }
interface IngredientOption { id: number; name: string; unit: string }

const KEYS = { products: ["menu", "products"], categories: ["menu", "categories"], addons: ["menu", "addons"] };

function useCategories() {
  return useQuery({ queryKey: KEYS.categories, queryFn: () => api.get<AdminCategory[]>("/menu/categories/") });
}
function useAddons() {
  return useQuery({ queryKey: KEYS.addons, queryFn: () => api.get<AdminAddon[]>("/menu/addons/") });
}

async function uploadImage(path: string, file: File | null) {
  if (!file) return;
  const fd = new FormData();
  fd.append("image", file);
  await api.patch(path, fd);
}

function ImagePicker({ current, file, onFile, name }: { current: string | null; file: File | null; onFile: (f: File | null) => void; name: string }) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="flex items-center gap-3">
      <DishImage src={preview ?? current} name={name || "?"} className="size-20 rounded-lg" />
      <label className="cursor-pointer text-sm font-semibold text-brand-800 hover:underline">
        {current || file ? t("common.change") : t("common.upload")}
        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      </label>
    </div>
  );
}

function emptyProduct(category?: number): Omit<AdminProduct, "id" | "category_name" | "effective_price" | "image"> {
  return { category: category ?? 0, name: "", description: "", translations: {}, sku: "", shortcut_code: "", price: "",
    discount_percent: "0", station: "main", prep_minutes: 10, is_available: true, is_active: true, is_featured: false,
    show_on_website: true, show_on_qr: true, sort_order: 0, variants: [], addon_ids: [] };
}

function ProductDialog({ product, open, onClose }: { product: AdminProduct | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const cats = useCategories();
  const addons = useAddons();
  const [form, setForm] = useState(emptyProduct());
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    if (!open) return;
    setFile(null);
    setForm(product ? { ...product } : emptyProduct(cats.data?.[0]?.id));
  }, [open, product, cats.data]);
  const save = useAction(async () => {
    const translations = Object.fromEntries(Object.entries(form.translations).filter(([, v]) => v.name.trim()));
    const body = { ...form, translations, prep_minutes: Number(form.prep_minutes) || 0 };
    const saved = product
      ? await api.patch<AdminProduct>(`/menu/products/${product.id}/`, body)
      : await api.post<AdminProduct>("/menu/products/", body);
    await uploadImage(`/menu/products/${saved.id}/`, file);
    return saved;
  }, { invalidate: [KEYS.products, ["menu"]], success: t("menu.productSaved"), onSuccess: onClose });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setVariant = (i: number, patch: Partial<AdminVariant>) =>
    set("variants", form.variants.map((v, idx) => (idx === i ? { ...v, ...patch } : patch.is_default ? { ...v, is_default: false } : v)));
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} size="lg" title={product ? product.name : t("menu.newProduct")}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" form="product-form" loading={save.isPending} disabled={!can("menu", product ? "update" : "create")}>{t("common.save")}</Button>
      </>}>
      <form id="product-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <ImagePicker current={product?.image ?? null} file={file} onFile={setFile} name={form.name} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("menu.defaultName")}>{(id) => <Input id={id} required value={form.name} onChange={(e) => set("name", e.target.value)} />}</Field>
          <Field label={t("menu.category")}>{(id) => (
            <Select id={id} required value={form.category || ""} onChange={(e) => set("category", Number(e.target.value))}>
              <option value="" disabled>{t("common.select")}</option>
              {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}</Field>
        </div>
        <Field label={t("common.description")}>{(id) => <Textarea id={id} value={form.description} onChange={(e) => set("description", e.target.value)} />}</Field>
        <fieldset className="space-y-2 rounded-lg border border-line p-3">
          <legend className="px-1 text-xs font-semibold text-ink-2">{t("menu.translations")}</legend>
          {LANGUAGES.map((l) => {
            const tr = form.translations[l.code] ?? { name: "", description: "" };
            const upd = (p: Partial<typeof tr>) => set("translations", { ...form.translations, [l.code]: { ...tr, ...p } });
            return (
              <div key={l.code} className="grid gap-2 sm:grid-cols-[3rem_1fr_2fr] sm:items-center">
                <span className="text-xs font-bold text-muted">{l.label}</span>
                <Input aria-label={`${t("common.name")} ${l.label}`} placeholder={t("common.name")} value={tr.name} onChange={(e) => upd({ name: e.target.value })} />
                <Input aria-label={`${t("common.description")} ${l.label}`} placeholder={t("common.description")} value={tr.description} onChange={(e) => upd({ description: e.target.value })} />
              </div>
            );
          })}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t("common.price")}>{(id) => <Input id={id} required type="number" min="0" step="any" value={form.price} onChange={(e) => set("price", e.target.value)} />}</Field>
          <Field label={t("menu.discountPercent")}>{(id) => <Input id={id} type="number" min="0" max="100" step="any" value={form.discount_percent} onChange={(e) => set("discount_percent", e.target.value)} />}</Field>
          <Field label={t("menu.station")}>{(id) => (
            <Select id={id} value={form.station} onChange={(e) => set("station", e.target.value as Station)}>
              {STATIONS.map((s) => <option key={s} value={s}>{t(`station.${s}`)}</option>)}
            </Select>
          )}</Field>
          <Field label={t("menu.prepMinutes")}>{(id) => <Input id={id} type="number" min="0" value={form.prep_minutes} onChange={(e) => set("prep_minutes", Number(e.target.value))} />}</Field>
          <Field label={t("menu.sku")}>{(id) => <Input id={id} value={form.sku} onChange={(e) => set("sku", e.target.value)} />}</Field>
          <Field label={t("menu.shortcut")}>{(id) => <Input id={id} value={form.shortcut_code} onChange={(e) => set("shortcut_code", e.target.value)} />}</Field>
          <Field label={t("common.sortOrder")}>{(id) => <Input id={id} type="number" value={form.sort_order} onChange={(e) => set("sort_order", Number(e.target.value))} />}</Field>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {([["is_available", "menu.available"], ["is_featured", "menu.featured"], ["show_on_website", "menu.showOnWebsite"],
            ["show_on_qr", "menu.showOnQr"], ["is_active", "common.active"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-sm">
              {t(label)} <Switch checked={form[k]} onCheckedChange={(v) => set(k, v)} label={t(label)} />
            </label>
          ))}
        </div>
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-bold">{t("menu.variants")}</h4>
            <Button type="button" size="xs" variant="secondary" onClick={() => set("variants", [...form.variants,
              { name: "", name_translations: {}, price_delta: "0", is_default: form.variants.length === 0, is_available: true, sort_order: form.variants.length }])}>
              <Plus /> {t("menu.addVariant")}
            </Button>
          </div>
          {form.variants.map((v, i) => (
            <div key={v.id ?? `n${i}`} className="mb-2 grid grid-cols-[1fr_8rem_auto_auto] items-center gap-2">
              <Input aria-label={t("common.name")} required placeholder={t("common.name")} value={v.name} onChange={(e) => setVariant(i, { name: e.target.value })} />
              <Input aria-label={t("menu.priceDelta")} type="number" step="any" value={v.price_delta} onChange={(e) => setVariant(i, { price_delta: e.target.value })} />
              <label className="flex items-center gap-1.5 text-xs"><input type="radio" name="default-variant" checked={v.is_default} onChange={() => setVariant(i, { is_default: true })} />{t("menu.defaultVariant")}</label>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={() => set("variants", form.variants.filter((_, idx) => idx !== i))}><Trash2 /></Button>
            </div>
          ))}
        </section>
        <section>
          <h4 className="mb-2 text-sm font-bold">{t("menu.addons")}</h4>
          <div className="flex flex-wrap gap-2">
            {addons.data?.map((a) => {
              const on = form.addon_ids.includes(a.id);
              return (
                <button type="button" key={a.id} onClick={() => set("addon_ids", on ? form.addon_ids.filter((x) => x !== a.id) : [...form.addon_ids, a.id])}
                  className={cn("rounded-full border px-3 py-1 text-xs font-semibold", on ? "border-brand-900 bg-brand-900 text-white" : "border-line")}>
                  {a.name} +{money(a.price)}
                </button>
              );
            })}
          </div>
        </section>
      </form>
      {product && can("inventory", "update") && <RecipeEditor product={product} />}
    </Dialog>
  );
}

function RecipeEditor({ product }: { product: AdminProduct }) {
  const { t } = useTranslation();
  const recipe = useQuery({ queryKey: ["recipe", product.id], queryFn: () => api.get<(RecipeLine & { id: number })[]>("/inventory/recipes/", { product: product.id }) });
  const ingredients = useQuery({ queryKey: ["inventory", "ingredients", "options"],
    queryFn: () => api.get<Page<IngredientOption>>("/inventory/ingredients/", { page_size: 500, is_active: true }) });
  const [lines, setLines] = useState<RecipeLine[]>([]);
  useEffect(() => { if (recipe.data) setLines(recipe.data.map(({ variant, ingredient, quantity }) => ({ variant, ingredient, quantity }))); }, [recipe.data]);
  const save = useAction(() => api.put("/inventory/recipes/", { product: product.id, lines }), { invalidate: [["recipe", product.id]], success: t("inventory.recipeSaved") });
  const unit = (id: number) => ingredients.data?.results.find((i) => i.id === id)?.unit ?? "";
  return (
    <section className="mt-6 border-t border-line pt-4">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-sm font-bold">{t("inventory.recipeFor", { name: product.name })} <span className="font-normal text-muted">({t("inventory.perPortion")})</span></h4>
        <Button size="xs" variant="secondary" onClick={() => setLines([...lines, { variant: null, ingredient: ingredients.data?.results[0]?.id ?? 0, quantity: "" }])}><Plus /> {t("inventory.addIngredient")}</Button>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="mb-2 grid grid-cols-[1fr_9rem_7rem_auto] items-center gap-2">
          <Select aria-label={t("inventory.ingredients")} value={l.ingredient} onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, ingredient: Number(e.target.value) } : x))}>
            {ingredients.data?.results.map((ing) => <option key={ing.id} value={ing.id}>{ing.name}</option>)}
          </Select>
          <Select aria-label={t("menu.variants")} value={l.variant ?? ""} onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, variant: e.target.value ? Number(e.target.value) : null } : x))}>
            <option value="">{t("common.all")}</option>
            {product.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
          <div className="relative">
            <Input aria-label={t("common.quantity")} type="number" step="any" min="0" value={l.quantity} onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, quantity: e.target.value } : x))} className="pr-8" />
            <span className="absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted">{unit(l.ingredient)}</span>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={() => setLines(lines.filter((_, idx) => idx !== i))}><Trash2 /></Button>
        </div>
      ))}
      <Button size="sm" className="mt-1" loading={save.isPending} disabled={lines.some((l) => !l.quantity || !l.ingredient)} onClick={() => save.mutate(undefined)}>{t("common.save")}</Button>
    </section>
  );
}

function ProductsTab() {
  const { t } = useTranslation();
  const can = useCan();
  const cats = useCategories();
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminProduct | null>(null);
  const [creating, setCreating] = useState(false);
  const [archive, setArchive] = useState<AdminProduct | null>(null);
  const q = useQuery({
    queryKey: [...KEYS.products, category, search, page],
    queryFn: () => api.get<Page<AdminProduct>>("/menu/products/", { category, search, page, is_active: true }),
    placeholderData: (p) => p,
  });
  const toggle = useAction((p: AdminProduct) => api.post(`/menu/products/${p.id}/availability/`, { is_available: !p.is_available }),
    { invalidate: [KEYS.products, ["menu"]], success: t("menu.availabilityChanged") });
  const remove = useAction((p: AdminProduct) => api.delete(`/menu/products/${p.id}/`), { invalidate: [KEYS.products], success: t("menu.archived"), onSuccess: () => setArchive(null) });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
          <Input className="pl-8" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <Select className="w-auto" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} aria-label={t("menu.category")}>
          <option value="">{t("menu.allCategories")}</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        {can("menu", "create") && <Button onClick={() => setCreating(true)}><Plus /> {t("menu.newProduct")}</Button>}
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} onRetry={() => q.refetch()} rowKey={(p) => p.id}
        page={page} total={q.data?.count} onPageChange={setPage} onRowClick={setEditing}
        columns={[
          { key: "name", header: t("common.name"), cell: (p) => (
            <div className="flex items-center gap-3">
              <DishImage src={p.image} name={p.name} station={p.station} className="size-10 rounded-md" />
              <div>
                <p className="font-semibold text-ink">{p.name}</p>
                <p className="text-xs text-muted">{p.category_name}{p.shortcut_code && ` · ${p.shortcut_code}`}</p>
              </div>
              {p.is_featured && <Badge tone="ok">{t("menu.featured")}</Badge>}
            </div>
          ) },
          { key: "station", header: t("menu.station"), cell: (p) => t(`station.${p.station}`) },
          { key: "variants", header: t("menu.variants"), cell: (p) => p.variants.length || "—" },
          { key: "price", header: t("common.price"), align: "right", cell: (p) => (
            <span className="num">{money(p.effective_price)}{Number(p.discount_percent) > 0 && <span className="ml-1 text-xs text-muted line-through">{money(p.price)}</span>}</span>
          ) },
          { key: "avail", header: t("menu.available"), align: "center", cell: (p) => (
            <span onClick={(e) => e.stopPropagation()}><Switch checked={p.is_available} disabled={!can("menu", "update")} onCheckedChange={() => toggle.mutate(p)} label={t("menu.available")} /></span>
          ) },
          { key: "actions", header: "", align: "right", cell: (p) => can("menu", "delete") && (
            <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={(e) => { e.stopPropagation(); setArchive(p); }}><Trash2 /></Button>
          ) },
        ]}
        empty={<p className="p-8 text-center text-sm text-muted">{t("menu.noProducts")}</p>} />
      <ProductDialog open={creating || !!editing} product={editing} onClose={() => { setEditing(null); setCreating(false); }} />
      <ConfirmDialog open={!!archive} onOpenChange={(v) => !v && setArchive(null)} title={archive?.name} danger confirmLabel={t("common.delete")}
        loading={remove.isPending} onConfirm={() => archive && remove.mutate(archive)} />
    </Card>
  );
}

function CategoriesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const cats = useCategories();
  const [edit, setEdit] = useState<Partial<AdminCategory> | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async (c: Partial<AdminCategory>) => {
    const body = { name: c.name, translations: c.translations, icon: c.icon, sort_order: c.sort_order,
      is_active: c.is_active, default_station: c.default_station };
    const saved = c.id ? await api.patch<AdminCategory>(`/menu/categories/${c.id}/`, body) : await api.post<AdminCategory>("/menu/categories/", body);
    await uploadImage(`/menu/categories/${saved.id}/`, file);
  }, { invalidate: [KEYS.categories, ["menu"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  const remove = useAction((c: AdminCategory) => api.delete(`/menu/categories/${c.id}/`), { invalidate: [KEYS.categories], success: t("common.deleted") });
  return (
    <Card>
      <div className="flex justify-end border-b border-line p-3">
        {can("menu", "create") && <Button onClick={() => { setFile(null); setEdit({ name: "", translations: {}, icon: "cooking-pot", sort_order: 0, is_active: true, default_station: "main" }); }}><Plus /> {t("menu.newCategory")}</Button>}
      </div>
      <DataTable rows={cats.data} isLoading={cats.isLoading} error={cats.error} rowKey={(c) => c.id} onRowClick={(c) => { setFile(null); setEdit(c); }}
        columns={[
          { key: "name", header: t("common.name"), cell: (c) => <span className="flex items-center gap-2 font-semibold text-ink"><CategoryIcon name={c.icon} className="size-4" />{c.name}</span> },
          { key: "count", header: t("menu.products"), cell: (c) => c.product_count ?? "—" },
          { key: "station", header: t("menu.station"), cell: (c) => t(`station.${c.default_station}`) },
          { key: "sort", header: t("common.sortOrder"), cell: (c) => c.sort_order },
          { key: "active", header: t("common.status"), cell: (c) => <Badge tone={c.is_active ? "ok" : "neutral"}>{c.is_active ? t("common.active") : t("common.inactive")}</Badge> },
          { key: "x", header: "", align: "right", cell: (c) => can("menu", "delete") && (
            <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={(e) => { e.stopPropagation(); remove.mutate(c); }}><Trash2 /></Button>
          ) },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={edit?.id ? edit.name : t("menu.newCategory")}
        footer={<Button type="submit" form="cat-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="cat-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(edit); }}>
            <ImagePicker current={edit.image ?? null} file={file} onFile={setFile} name={edit.name ?? ""} />
            <Field label={t("menu.defaultName")}>{(id) => <Input id={id} required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <TranslationInputs value={edit.translations ?? {}} onChange={(v) => setEdit({ ...edit, translations: v })} />
            <div className="grid grid-cols-3 gap-3">
              <Field label={t("menu.icon")}>{(id) => <Select id={id} value={edit.icon} onChange={(e) => setEdit({ ...edit, icon: e.target.value })}>{ICONS.map((i) => <option key={i}>{i}</option>)}</Select>}</Field>
              <Field label={t("menu.station")}>{(id) => <Select id={id} value={edit.default_station} onChange={(e) => setEdit({ ...edit, default_station: e.target.value as Station })}>{STATIONS.map((s) => <option key={s} value={s}>{t(`station.${s}`)}</option>)}</Select>}</Field>
              <Field label={t("common.sortOrder")}>{(id) => <Input id={id} type="number" value={edit.sort_order} onChange={(e) => setEdit({ ...edit, sort_order: Number(e.target.value) })} />}</Field>
            </div>
            <label className="flex items-center justify-between text-sm">{t("common.active")}<Switch checked={!!edit.is_active} onCheckedChange={(v) => setEdit({ ...edit, is_active: v })} /></label>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function AddonsTab() {
  const { t } = useTranslation();
  const can = useCan();
  const addons = useAddons();
  const [edit, setEdit] = useState<Partial<AdminAddon> | null>(null);
  const save = useAction((a: Partial<AdminAddon>) => a.id ? api.patch(`/menu/addons/${a.id}/`, a) : api.post("/menu/addons/", a),
    { invalidate: [KEYS.addons, ["menu"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  const remove = useAction((a: AdminAddon) => api.delete(`/menu/addons/${a.id}/`), { invalidate: [KEYS.addons], success: t("common.deleted") });
  return (
    <Card>
      <div className="flex justify-end border-b border-line p-3">
        {can("menu", "create") && <Button onClick={() => setEdit({ name: "", name_translations: {}, price: "0", is_available: true })}><Plus /> {t("menu.newAddon")}</Button>}
      </div>
      <DataTable rows={addons.data} isLoading={addons.isLoading} error={addons.error} rowKey={(a) => a.id} onRowClick={setEdit}
        columns={[
          { key: "name", header: t("common.name"), cell: (a) => <span className="font-semibold text-ink">{a.name}</span> },
          { key: "price", header: t("common.price"), align: "right", cell: (a) => <span className="num">{money(a.price)}</span> },
          { key: "avail", header: t("menu.available"), cell: (a) => <Badge tone={a.is_available ? "ok" : "neutral"}>{a.is_available ? t("menu.available") : t("menu.soldOut")}</Badge> },
          { key: "x", header: "", align: "right", cell: (a) => can("menu", "delete") && (
            <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={(e) => { e.stopPropagation(); remove.mutate(a); }}><Trash2 /></Button>
          ) },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={edit?.id ? edit.name : t("menu.newAddon")} size="sm"
        footer={<Button type="submit" form="addon-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="addon-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(edit); }}>
            <Field label={t("menu.defaultName")}>{(id) => <Input id={id} required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <TranslationInputs value={edit.name_translations ?? {}} onChange={(v) => setEdit({ ...edit, name_translations: v })} />
            <Field label={t("common.price")}>{(id) => <Input id={id} type="number" min="0" step="any" required value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} />}</Field>
            <label className="flex items-center justify-between text-sm">{t("menu.available")}<Switch checked={!!edit.is_available} onCheckedChange={(v) => setEdit({ ...edit, is_available: v })} /></label>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

export default function MenuPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("menu.title")} />
      <Tabs defaultValue="products">
        <TabsList>
          <TabsTrigger value="products">{t("menu.products")}</TabsTrigger>
          <TabsTrigger value="categories">{t("menu.categories")}</TabsTrigger>
          <TabsTrigger value="addons">{t("menu.addons")}</TabsTrigger>
        </TabsList>
        <TabsContent value="products"><ProductsTab /></TabsContent>
        <TabsContent value="categories"><CategoriesTab /></TabsContent>
        <TabsContent value="addons"><AddonsTab /></TabsContent>
      </Tabs>
    </div>
  );
}
