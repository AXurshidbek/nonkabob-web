import { useQuery } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SESSION_KEY } from "@/features/auth/useSession";
import { LANGUAGES } from "@/i18n";
import { api, type Page } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { ModuleInfo, PaymentMethod } from "@/lib/types";
import { useCan } from "@/stores/auth";
import { TranslationInputs, useAction } from "../shared/forms";

type Translated = Record<string, string>;
interface Profile { id: number; name: string; slug: string; legal_name: string; tagline: Translated; about: Translated; delivery_info: Translated;
  logo: string | null; cover_image: string | null; primary_color: string; accent_color: string; phone: string; email: string; address: string;
  latitude: string | null; longitude: string | null; social_links: Record<string, string>;
  working_hours: { day: number; open: string; close: string; closed: boolean }[] }
interface GeneralSettings { currency: string; currency_decimals: number; default_language: string; enabled_languages: string[]; tax_rate: string;
  tax_inclusive: boolean; service_charge_rate: string; service_charge_dine_in_only: boolean; default_delivery_fee: string; rounding_mode: string;
  qr_auto_accept: boolean; qr_ordering_enabled: boolean; website_ordering_enabled: boolean; allow_negative_stock: boolean;
  order_number_prefix: string; receipt_footer: Translated }
interface Branch { id: number; name: string; code: string; address: string; phone: string; is_main: boolean; is_active: boolean }
interface Domain { id: number; host: string; is_primary: boolean; is_verified: boolean }
interface AuditEntry { id: number; action: string; entity_type: string; entity_id: string; summary: string; user_name: string | null; ip_address: string | null; created_at: string }
interface GalleryImage { id: number; image: string; caption: string; sort_order: number }

const SETTINGS_KEYS = { profile: ["settings", "profile"], general: ["settings", "general"], modules: ["settings", "modules"] };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <Card><CardHeader title={title} /><CardBody className="space-y-4">{children}</CardBody></Card>;
}

function TextTranslations({ label, value, onChange, multiline }: { label: string; value: Translated; onChange: (v: Translated) => void; multiline?: boolean }) {
  if (!multiline) return <TranslationInputs label={label} value={value} onChange={onChange} />;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-semibold text-ink-2">{label}</legend>
      {LANGUAGES.map((l) => (
        <Field key={l.code} label={l.name}>{(id) => <Textarea id={id} value={value[l.code] ?? ""} onChange={(e) => onChange({ ...value, [l.code]: e.target.value })} />}</Field>
      ))}
    </fieldset>
  );
}

function ProfileTab() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: SETTINGS_KEYS.profile, queryFn: () => api.get<Profile>("/settings/restaurant/") });
  const [p, setP] = useState<Profile | null>(null);
  const [files, setFiles] = useState<{ logo?: File; cover_image?: File }>({});
  useEffect(() => { if (q.data) setP(q.data); }, [q.data]);
  const save = useAction(async () => {
    const { name, legal_name, tagline, about, delivery_info, primary_color, accent_color, phone, email, address, social_links, working_hours } = p!;
    await api.patch("/settings/restaurant/", { name, legal_name, tagline, about, delivery_info, primary_color, accent_color, phone, email, address,
      social_links, working_hours, latitude: p!.latitude || null, longitude: p!.longitude || null });
    if (files.logo || files.cover_image) {
      const fd = new FormData();
      if (files.logo) fd.append("logo", files.logo);
      if (files.cover_image) fd.append("cover_image", files.cover_image);
      await api.patch("/settings/restaurant/", fd);
    }
  }, { invalidate: [SETTINGS_KEYS.profile, SESSION_KEY], success: t("common.saved"), onSuccess: () => setFiles({}) });
  if (q.isLoading || !p) return q.error ? <ErrorState error={q.error} /> : <LoadingState />;
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setP({ ...p, [k]: v });
  const days = t("settings.days", { returnObjects: true }) as string[];
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => p.working_hours.find((h) => h.day === d) ?? { day: d, open: "10:00", close: "22:00", closed: true });
  const setHour = (d: number, patch: Partial<Profile["working_hours"][number]>) => set("working_hours", hours.map((h) => h.day === d ? { ...h, ...patch } : h));
  const disabled = !can("settings", "update");
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <fieldset disabled={disabled} className="space-y-4">
        <Section title={t("settings.profile")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("settings.restaurantName")}>{(id) => <Input id={id} required value={p.name} onChange={(e) => set("name", e.target.value)} />}</Field>
            <Field label={t("settings.legalName")}>{(id) => <Input id={id} value={p.legal_name} onChange={(e) => set("legal_name", e.target.value)} />}</Field>
            <Field label={t("common.phone")}>{(id) => <Input id={id} type="tel" value={p.phone} onChange={(e) => set("phone", e.target.value)} />}</Field>
            <Field label={t("common.email")}>{(id) => <Input id={id} type="email" value={p.email} onChange={(e) => set("email", e.target.value)} />}</Field>
            <Field label={t("common.address")} className="sm:col-span-2">{(id) => <Input id={id} value={p.address} onChange={(e) => set("address", e.target.value)} />}</Field>
            <Field label={t("settings.latitude")}>{(id) => <Input id={id} type="number" step="any" value={p.latitude ?? ""} onChange={(e) => set("latitude", e.target.value)} />}</Field>
            <Field label={t("settings.longitude")}>{(id) => <Input id={id} type="number" step="any" value={p.longitude ?? ""} onChange={(e) => set("longitude", e.target.value)} />}</Field>
          </div>
          <TranslationInputs label={t("settings.tagline")} value={p.tagline} onChange={(v) => set("tagline", v)} />
          <TextTranslations label={t("settings.about")} value={p.about} onChange={(v) => set("about", v)} multiline />
          <TextTranslations label={t("settings.deliveryInfo")} value={p.delivery_info} onChange={(v) => set("delivery_info", v)} multiline />
        </Section>
        <Section title={t("settings.brandColors")}>
          <div className="grid gap-4 sm:grid-cols-2">
            {(["primary_color", "accent_color"] as const).map((k) => (
              <Field key={k} label={t(k === "primary_color" ? "settings.primaryColor" : "settings.accentColor")}>{(id) => (
                <div className="flex items-center gap-2">
                  <input id={id} type="color" value={p[k]} onChange={(e) => set(k, e.target.value)} className="h-9 w-12 rounded border border-line" />
                  <Input value={p[k]} pattern="#[0-9a-fA-F]{6}" onChange={(e) => set(k, e.target.value)} aria-label={k} className="num w-32" />
                </div>
              )}</Field>
            ))}
            {(["logo", "cover_image"] as const).map((k) => (
              <Field key={k} label={t(k === "logo" ? "settings.logo" : "settings.cover")}>{(id) => (
                <div className="flex items-center gap-3">
                  {p[k] && <img src={p[k]!} alt="" className="size-14 rounded-md border border-line object-cover" />}
                  <input id={id} type="file" accept="image/jpeg,image/png,image/webp" className="text-xs" onChange={(e) => setFiles({ ...files, [k]: e.target.files?.[0] })} />
                </div>
              )}</Field>
            ))}
          </div>
        </Section>
        <Section title={t("settings.workingHours")}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const h = hours.find((x) => x.day === d)!;
            return (
              <div key={d} className="grid grid-cols-[8rem_auto_7rem_7rem] items-center gap-3 text-sm">
                <span className="font-semibold">{days[d]}</span>
                <Switch checked={!h.closed} onCheckedChange={(v) => setHour(d, { closed: !v })} label={days[d]} />
                <Input type="time" aria-label={`${days[d]} open`} disabled={h.closed} value={h.open} onChange={(e) => setHour(d, { open: e.target.value })} />
                <Input type="time" aria-label={`${days[d]} close`} disabled={h.closed} value={h.close} onChange={(e) => setHour(d, { close: e.target.value })} />
              </div>
            );
          })}
        </Section>
        <Section title={t("settings.social")}>
          <div className="grid gap-3 sm:grid-cols-3">
            {["instagram", "telegram", "facebook"].map((k) => (
              <Field key={k} label={k}>{(id) => <Input id={id} type="url" value={p.social_links[k] ?? ""} onChange={(e) => set("social_links", { ...p.social_links, [k]: e.target.value })} />}</Field>
            ))}
          </div>
        </Section>
      </fieldset>
      {!disabled && <div className="flex justify-end"><Button type="submit" size="lg" loading={save.isPending}>{t("common.save")}</Button></div>}
    </form>
  );
}

function GeneralTab() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: SETTINGS_KEYS.general, queryFn: () => api.get<GeneralSettings>("/settings/general/") });
  const [s, setS] = useState<GeneralSettings | null>(null);
  useEffect(() => { if (q.data) setS(q.data); }, [q.data]);
  const save = useAction(() => api.patch("/settings/general/", s), { invalidate: [SETTINGS_KEYS.general, SESSION_KEY], success: t("common.saved") });
  if (!s) return q.error ? <ErrorState error={q.error} /> : <LoadingState />;
  const set = <K extends keyof GeneralSettings>(k: K, v: GeneralSettings[K]) => setS({ ...s, [k]: v });
  const toggle = (k: "tax_inclusive" | "service_charge_dine_in_only" | "qr_auto_accept" | "qr_ordering_enabled" | "website_ordering_enabled" | "allow_negative_stock", label: string, help?: string) => (
    <label className="flex items-start justify-between gap-4 rounded-md border border-line px-3 py-2.5 text-sm">
      <span><span className="font-semibold">{label}</span>{help && <span className="mt-0.5 block text-xs text-muted">{help}</span>}</span>
      <Switch checked={s[k]} onCheckedChange={(v) => set(k, v)} label={label} />
    </label>
  );
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <fieldset disabled={!can("settings", "update")} className="space-y-4">
        <Section title={t("settings.general")}>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={t("settings.currency")}>{(id) => <Input id={id} required maxLength={3} value={s.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} />}</Field>
            <Field label={t("settings.decimals")}>{(id) => <Input id={id} type="number" min={0} max={3} value={s.currency_decimals} onChange={(e) => set("currency_decimals", Number(e.target.value))} />}</Field>
            <Field label={t("settings.taxRate")}>{(id) => <Input id={id} type="number" step="any" min={0} max={100} value={s.tax_rate} onChange={(e) => set("tax_rate", e.target.value)} />}</Field>
            <Field label={t("settings.serviceRate")}>{(id) => <Input id={id} type="number" step="any" min={0} max={100} value={s.service_charge_rate} onChange={(e) => set("service_charge_rate", e.target.value)} />}</Field>
            <Field label={t("settings.defaultDeliveryFee")}>{(id) => <Input id={id} type="number" step="any" min={0} value={s.default_delivery_fee} onChange={(e) => set("default_delivery_fee", e.target.value)} />}</Field>
            <Field label={t("settings.orderPrefix")}>{(id) => <Input id={id} maxLength={10} value={s.order_number_prefix} onChange={(e) => set("order_number_prefix", e.target.value)} />}</Field>
            <Field label={t("settings.defaultLanguage")}>{(id) => (
              <Select id={id} value={s.default_language} onChange={(e) => set("default_language", e.target.value)}>
                {LANGUAGES.filter((l) => s.enabled_languages.includes(l.code)).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
              </Select>
            )}</Field>
          </div>
          <fieldset>
            <legend className="mb-2 text-xs font-semibold text-ink-2">{t("settings.languages")}</legend>
            <div className="flex gap-4">
              {LANGUAGES.map((l) => (
                <label key={l.code} className="flex items-center gap-2 text-sm">
                  <Switch checked={s.enabled_languages.includes(l.code)} label={l.name}
                    onCheckedChange={(v) => set("enabled_languages", v ? [...s.enabled_languages, l.code] : s.enabled_languages.filter((x) => x !== l.code))} />
                  {l.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-2 sm:grid-cols-2">
            {toggle("tax_inclusive", t("settings.taxInclusive"))}
            {toggle("service_charge_dine_in_only", t("settings.serviceDineInOnly"))}
            {toggle("qr_ordering_enabled", t("settings.qrEnabled"))}
            {toggle("qr_auto_accept", t("settings.qrAutoAccept"), t("settings.qrAutoAcceptHelp"))}
            {toggle("website_ordering_enabled", t("settings.websiteOrdering"))}
            {toggle("allow_negative_stock", t("settings.negativeStock"))}
          </div>
          <TranslationInputs label={t("settings.receiptFooter")} value={s.receipt_footer ?? {}} onChange={(v) => set("receipt_footer", v)} />
        </Section>
        <Section title={t("settings.printers")}>
          <p className="flex items-start gap-2 text-sm text-ink-2"><Printer className="mt-0.5 size-4 shrink-0" /> {t("settings.printersHelp")}</p>
        </Section>
      </fieldset>
      {can("settings", "update") && <div className="flex justify-end"><Button type="submit" size="lg" loading={save.isPending}>{t("common.save")}</Button></div>}
    </form>
  );
}

function ModulesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: SETTINGS_KEYS.modules, queryFn: () => api.get<ModuleInfo[]>("/settings/modules/") });
  const save = useAction((v: Record<string, boolean>) => api.put("/settings/modules/", { modules: v }),
    { invalidate: [SETTINGS_KEYS.modules, SESSION_KEY, ["staff"]], success: t("common.saved") });
  if (!q.data) return q.error ? <ErrorState error={q.error} /> : <LoadingState />;
  return (
    <Card>
      <CardHeader title={t("settings.modules")} subtitle={t("settings.moduleHelp")} />
      <ul className="divide-y divide-line border-t border-line">
        {q.data.map((m) => (
          <li key={m.code} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-ink">{t(`moduleNames.${m.code}`, { defaultValue: m.name })}</span>
              {m.is_core && <Badge tone="brand">{t("settings.core")}</Badge>}
              {m.in_plan === false && <Badge tone="warn">{t("settings.notInPlan")}</Badge>}
            </div>
            <Switch checked={m.is_enabled} disabled={m.is_core || m.in_plan === false || !can("settings", "update") || save.isPending}
              onCheckedChange={(v) => save.mutate({ [m.code]: v })} label={m.name} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function BranchesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["settings", "branches"], queryFn: () => api.get<Page<Branch>>("/settings/branches/") });
  const [edit, setEdit] = useState<Partial<Branch> | null>(null);
  const save = useAction(() => edit!.id ? api.patch(`/settings/branches/${edit!.id}/`, edit) : api.post("/settings/branches/", edit),
    { invalidate: [["settings", "branches"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  return (
    <Card>
      <CardHeader title={t("settings.branches")} actions={can("settings", "update") && <Button size="sm" onClick={() => setEdit({ is_active: true })}><Plus /> {t("common.add")}</Button>} />
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(b) => b.id} onRowClick={can("settings", "update") ? setEdit : undefined}
        columns={[
          { key: "n", header: t("common.name"), cell: (b) => <span className="font-semibold text-ink">{b.name} {b.is_main && <Badge tone="brand">{t("settings.mainBranch")}</Badge>}</span> },
          { key: "c", header: t("common.code"), cell: (b) => b.code },
          { key: "a", header: t("common.address"), cell: (b) => b.address || "—" },
          { key: "p", header: t("common.phone"), cell: (b) => b.phone || "—" },
          { key: "s", header: t("common.status"), cell: (b) => <Badge tone={b.is_active ? "ok" : "neutral"}>{b.is_active ? t("common.active") : t("common.inactive")}</Badge> },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} size="sm" title={edit?.name || t("settings.branches")}
        footer={<Button type="submit" form="branch-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="branch-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
            {(["name", "code", "address", "phone"] as const).map((k) => (
              <Field key={k} label={t(`common.${k === "code" ? "code" : k === "name" ? "name" : k}` as "common.name")}>{(id) =>
                <Input id={id} required={k === "name" || k === "code"} value={edit[k] ?? ""} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />}</Field>
            ))}
            <label className="flex items-center justify-between text-sm">{t("common.active")}<Switch checked={edit.is_active ?? true} onCheckedChange={(v) => setEdit({ ...edit, is_active: v })} /></label>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function PaymentMethodsTab() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["finance", "methods"], queryFn: () => api.get<PaymentMethod[]>("/finance/payment-methods/") });
  const [edit, setEdit] = useState<Partial<PaymentMethod> | null>(null);
  const save = useAction(() => edit!.id ? api.patch(`/finance/payment-methods/${edit!.id}/`, edit) : api.post("/finance/payment-methods/", edit),
    { invalidate: [["finance", "methods"]], success: t("common.saved"), onSuccess: () => setEdit(null) });
  return (
    <Card>
      <CardHeader title={t("settings.paymentMethods")} actions={can("settings", "update") &&
        <Button size="sm" onClick={() => setEdit({ kind: "other", is_active: true, name_translations: {}, sort_order: 0 })}><Plus /> {t("finance.newMethod")}</Button>} />
      <DataTable rows={q.data} isLoading={q.isLoading} error={q.error} rowKey={(m) => m.id} onRowClick={can("settings", "update") ? setEdit : undefined}
        columns={[
          { key: "n", header: t("common.name"), cell: (m) => <span className="font-semibold text-ink">{m.name}</span> },
          { key: "c", header: t("common.code"), cell: (m) => <span className="num">{m.code}</span> },
          { key: "k", header: t("finance.kind"), cell: (m) => m.kind },
          { key: "s", header: t("common.status"), cell: (m) => <Badge tone={m.is_active ? "ok" : "neutral"}>{m.is_active ? t("common.active") : t("common.inactive")}</Badge> },
        ]} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)} title={edit?.name || t("finance.newMethod")}
        footer={<Button type="submit" form="pm-form" loading={save.isPending}>{t("common.save")}</Button>}>
        {edit && (
          <form id="pm-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t("common.name")}>{(id) => <Input id={id} required value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
              <Field label={t("common.code")}>{(id) => <Input id={id} required disabled={!!edit.id} value={edit.code ?? ""} onChange={(e) => setEdit({ ...edit, code: e.target.value.toLowerCase() })} />}</Field>
              <Field label={t("finance.kind")}>{(id) => (
                <Select id={id} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as PaymentMethod["kind"] })}>
                  {["cash", "card", "transfer", "other"].map((k) => <option key={k}>{k}</option>)}
                </Select>
              )}</Field>
            </div>
            <TranslationInputs value={edit.name_translations ?? {}} onChange={(v) => setEdit({ ...edit, name_translations: v })} />
            <label className="flex items-center justify-between text-sm">{t("common.active")}<Switch checked={edit.is_active ?? true} onCheckedChange={(v) => setEdit({ ...edit, is_active: v })} /></label>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function WebsiteTab() {
  const { t } = useTranslation();
  const can = useCan();
  const gallery = useQuery({ queryKey: ["website", "gallery"], queryFn: () => api.get<Page<GalleryImage>>("/website/gallery/", { page_size: 100 }), enabled: can("website") });
  const domains = useQuery({ queryKey: ["settings", "domains"], queryFn: () => api.get<Page<Domain>>("/settings/domains/") });
  const [host, setHost] = useState("");
  const [caption, setCaption] = useState("");
  const upload = useAction((f: File) => {
    const fd = new FormData();
    fd.append("image", f);
    fd.append("caption", caption);
    return api.post("/website/gallery/", fd);
  }, { invalidate: [["website", "gallery"]], success: t("common.saved"), onSuccess: () => setCaption("") });
  const removeImage = useAction((id: number) => api.delete(`/website/gallery/${id}/`), { invalidate: [["website", "gallery"]], success: t("common.deleted") });
  const addDomain = useAction(() => api.post("/settings/domains/", { host, is_primary: false }), { invalidate: [["settings", "domains"]], success: t("common.saved"), onSuccess: () => setHost("") });
  const removeDomain = useAction((id: number) => api.delete(`/settings/domains/${id}/`), { invalidate: [["settings", "domains"]], success: t("common.deleted") });
  return (
    <div className="space-y-4">
      {can("website") && (
        <Section title={t("settings.gallery")}>
          {can("website", "update") && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("common.description")}>{(id) => <Input id={id} value={caption} onChange={(e) => setCaption(e.target.value)} />}</Field>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-brand-900 px-4 text-sm font-semibold text-white">
                <Plus className="size-4" /> {t("settings.addPhoto")}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
              </label>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {gallery.data?.results.map((g) => (
              <figure key={g.id} className="group relative overflow-hidden rounded-lg border border-line">
                <img src={g.image} alt={g.caption} className="aspect-square w-full object-cover" />
                {g.caption && <figcaption className="truncate px-2 py-1 text-xs">{g.caption}</figcaption>}
                {can("website", "update") && (
                  <Button size="icon-sm" variant="secondary" className="absolute top-1 right-1" aria-label={t("common.delete")} onClick={() => removeImage.mutate(g.id)}><Trash2 /></Button>
                )}
              </figure>
            ))}
          </div>
        </Section>
      )}
      <Section title={t("settings.domains")}>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {domains.data?.results.map((d) => (
            <li key={d.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className="num">{d.host}</span>
              <span className="flex items-center gap-2">
                <Badge tone={d.is_verified ? "ok" : "warn"}>{d.is_verified ? t("settings.verified") : t("settings.pendingVerification")}</Badge>
                {can("settings", "update") && <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => removeDomain.mutate(d.id)}><Trash2 /></Button>}
              </span>
            </li>
          ))}
        </ul>
        {can("settings", "update") && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addDomain.mutate(undefined); }}>
            <Input placeholder="menu.example.uz" aria-label={t("settings.domains")} required value={host} onChange={(e) => setHost(e.target.value.trim().toLowerCase())} className="max-w-xs" />
            <Button type="submit" variant="secondary" loading={addDomain.isPending}>{t("common.add")}</Button>
          </form>
        )}
      </Section>
    </div>
  );
}

function AuditTab() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const q = useQuery({ queryKey: ["settings", "audit", page, search], queryFn: () => api.get<Page<AuditEntry>>("/settings/audit-logs/", { page, search }), placeholderData: (p) => p });
  return (
    <Card>
      <div className="border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(a) => a.id} page={page} total={q.data?.count} onPageChange={setPage} dense
        columns={[
          { key: "w", header: t("settings.when"), cell: (a) => <span className="text-xs whitespace-nowrap">{dateTime(a.created_at)}</span> },
          { key: "u", header: t("settings.user"), cell: (a) => a.user_name ?? "—" },
          { key: "a", header: t("settings.action"), cell: (a) => <span className="num text-xs">{a.action}</span> },
          { key: "e", header: t("settings.entity"), cell: (a) => <span className="text-xs">{a.entity_type} {a.entity_id}</span> },
          { key: "s", header: t("common.details"), cell: (a) => <span className="line-clamp-1 text-xs">{a.summary}</span> },
          { key: "ip", header: "IP", cell: (a) => <span className="num text-xs">{a.ip_address ?? "—"}</span> },
        ]} />
    </Card>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title={t("settings.title")} />
      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">{t("settings.profile")}</TabsTrigger>
          <TabsTrigger value="general">{t("settings.general")}</TabsTrigger>
          <TabsTrigger value="modules">{t("settings.modules")}</TabsTrigger>
          <TabsTrigger value="branches">{t("settings.branches")}</TabsTrigger>
          <TabsTrigger value="payments">{t("settings.paymentMethods")}</TabsTrigger>
          <TabsTrigger value="website">{t("settings.website")}</TabsTrigger>
          <TabsTrigger value="audit">{t("settings.audit")}</TabsTrigger>
        </TabsList>
        <TabsContent value="profile"><ProfileTab /></TabsContent>
        <TabsContent value="general"><GeneralTab /></TabsContent>
        <TabsContent value="modules"><ModulesTab /></TabsContent>
        <TabsContent value="branches"><BranchesTab /></TabsContent>
        <TabsContent value="payments"><PaymentMethodsTab /></TabsContent>
        <TabsContent value="website"><WebsiteTab /></TabsContent>
        <TabsContent value="audit"><AuditTab /></TabsContent>
      </Tabs>
    </div>
  );
}
