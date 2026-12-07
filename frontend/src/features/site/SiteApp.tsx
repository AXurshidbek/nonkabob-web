import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Camera, CheckCircle2, Clock, Mail, MapPin, Menu as MenuIcon, Minus, Phone, Plus, Send, ShoppingBag, Truck, UtensilsCrossed, X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ProductOptions, defaultSelection, type ProductSelection } from "@/components/menu/ProductOptions";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { DishImage, KeyValue, LanguageSwitch, Segmented } from "@/components/ui/misc";
import { EmptyState, ErrorState, LoadingState, Skeleton } from "@/components/ui/states";
import { setLanguage, storedLanguage } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { configureMoney, configureOrderPrefix, dateTime, money, orderNo } from "@/lib/format";
import type { MenuProduct } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { isOpenNow, useRestaurant, useSiteCart, useSiteMenu, useSiteSlug, type PublicRestaurant } from "./siteData";

function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-6xl px-4 sm:px-6", className)}>{children}</div>;
}

function SiteHeader({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  const count = useSiteCart((s) => s.lines.reduce((n, l) => n + l.quantity, 0));
  const [open, setOpen] = useState(false);
  const links = [
    { to: "/", label: t("site.home"), end: true }, { to: "/menu", label: t("site.menu") }, { to: "/about", label: t("site.about") },
    { to: "/gallery", label: t("site.gallery") }, { to: "/contact", label: t("site.contact") },
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
      <Container className="flex h-16 items-center gap-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center overflow-hidden rounded-lg text-white" style={{ background: r.primary_color }}>
            {r.logo ? <img src={r.logo} alt="" className="size-9 object-cover" /> : <UtensilsCrossed className="size-4" />}
          </span>
          <span className="text-base font-extrabold text-ink">{r.name}</span>
        </Link>
        <nav className="hidden flex-1 items-center gap-1 md:flex">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              className={({ isActive }) => cn("rounded-md px-3 py-2 text-sm font-semibold", isActive ? "text-ink" : "text-muted hover:text-ink")}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <LanguageSwitch scope="guest" available={r.languages} />
          <Button variant="secondary" size="icon" asChild className="relative">
            <Link to="/cart" aria-label={t("site.cart")}>
              <ShoppingBag />
              {count > 0 && <span className="num absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-accent-600 text-[10px] text-white">{count}</span>}
            </Link>
          </Button>
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setOpen(!open)} aria-label={t("site.menu")}>{open ? <X /> : <MenuIcon />}</Button>
        </div>
      </Container>
      {open && (
        <nav className="border-t border-line bg-surface px-4 py-2 md:hidden">
          {links.map((l) => (
            <Link key={l.to} to={l.to} onClick={() => setOpen(false)} className="block rounded-md px-2 py-2.5 text-sm font-semibold text-ink">{l.label}</Link>
          ))}
        </nav>
      )}
    </header>
  );
}

function Hours({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  const days = t("settings.days", { returnObjects: true }) as string[];
  const today = new Date().getDay();
  return (
    <ul className="space-y-1.5 text-sm">
      {[1, 2, 3, 4, 5, 6, 0].map((d) => {
        const h = r.working_hours.find((x) => x.day === d);
        return (
          <li key={d} className={cn("flex justify-between gap-4", d === today && "font-bold text-ink")}>
            <span>{days[d]}</span>
            <span className="num">{!h || h.closed ? t("common.closed") : `${h.open} – ${h.close}`}</span>
          </li>
        );
      })}
    </ul>
  );
}

function SiteFooter({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  return (
    <footer className="mt-20 border-t border-line bg-surface">
      <Container className="grid gap-8 py-10 sm:grid-cols-3">
        <div>
          <p className="text-base font-extrabold">{r.name}</p>
          <p className="mt-2 text-sm text-muted">{r.tagline}</p>
          <div className="mt-4 flex gap-2">
            {r.social_links.instagram && <a className="rounded-md border border-line p-2" href={r.social_links.instagram} target="_blank" rel="noreferrer" aria-label="Instagram"><Camera className="size-4" /></a>}
            {r.social_links.telegram && <a className="rounded-md border border-line p-2" href={r.social_links.telegram} target="_blank" rel="noreferrer" aria-label="Telegram"><Send className="size-4" /></a>}
          </div>
        </div>
        <div className="text-sm text-ink-2">
          <p className="mb-2 font-bold text-ink">{t("site.contact")}</p>
          <p className="flex items-center gap-2"><MapPin className="size-4" /> {r.address}</p>
          <p className="mt-1.5 flex items-center gap-2"><Phone className="size-4" /> <a href={`tel:${r.phone}`}>{r.phone}</a></p>
          <p className="mt-1.5 flex items-center gap-2"><Mail className="size-4" /> <a href={`mailto:${r.email}`}>{r.email}</a></p>
        </div>
        <div className="text-ink-2"><p className="mb-2 text-sm font-bold text-ink">{t("site.hours")}</p><Hours r={r} /></div>
      </Container>
      <Container className="flex items-center justify-between border-t border-line py-4 text-xs text-muted">
        <span>© {new Date().getFullYear()} {r.name}. {t("site.rights")}</span>
        <Link to="/login" className="hover:text-ink">{t("site.staffLogin")}</Link>
      </Container>
    </footer>
  );
}

function ProductDialog({ product, onClose }: { product: MenuProduct | null; onClose: () => void }) {
  const { t } = useTranslation();
  const add = useSiteCart((s) => s.add);
  const [sel, setSel] = useState<ProductSelection | null>(null);
  useEffect(() => setSel(product ? defaultSelection(product) : null), [product]);
  if (!product || !sel) return null;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={product.name} size="md"
      footer={
        <Button size="lg" disabled={!product.is_available} onClick={() => {
          add({ ...sel, productId: product.id, name: product.name, image: product.image, station: product.station });
          toast.success(product.name);
          onClose();
        }}>
          {t("site.addToCart")} · {money(sel.unitPrice * sel.quantity)}
        </Button>
      }>
      <DishImage src={product.image} name={product.name} station={product.station} className="mb-4 aspect-[16/9] w-full rounded-lg text-4xl" />
      <p className="mb-4 text-sm text-ink-2">{product.description}</p>
      <ProductOptions product={product} value={sel} onChange={setSel} />
    </Dialog>
  );
}

function ProductGrid({ products, onPick }: { products: MenuProduct[]; onPick: (p: MenuProduct) => void }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {products.map((p) => (
        <button key={p.id} onClick={() => onPick(p)} className="group overflow-hidden rounded-xl border border-line bg-surface text-left shadow-card transition hover:shadow-pop">
          <DishImage src={p.image} name={p.name} station={p.station} className="aspect-[4/3] w-full text-4xl transition group-hover:scale-[1.02]" />
          <div className="p-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-ink">{p.name}</h3>
              {p.is_featured && <Badge tone="ok">{t("guest.chef")}</Badge>}
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-muted">{p.description}</p>
            <div className="mt-3 flex items-center justify-between">
              <span className="num font-semibold text-ink">{money(p.effective_price)}</span>
              {p.is_available ? <span className="text-sm font-semibold text-brand-800">{t("site.addToCart")} →</span> : <Badge>{t("guest.soldOut")}</Badge>}
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

function HomePage({ r, slug }: { r: PublicRestaurant; slug: string }) {
  const { t } = useTranslation();
  const menu = useSiteMenu(slug);
  const [pick, setPick] = useState<MenuProduct | null>(null);
  const featured = (menu.data?.products ?? []).filter((p) => p.is_featured).slice(0, 6);
  const open = isOpenNow(r.working_hours);
  return (
    <>
      <section className="relative overflow-hidden text-white" style={{ background: r.primary_color }}>
        {r.cover_image && <img src={r.cover_image} alt="" className="absolute inset-0 size-full object-cover opacity-35" />}
        <Container className="relative py-20 sm:py-28">
          <Badge className={cn("mb-4 border-0", open ? "bg-ok-600 text-white" : "bg-white/20 text-white")}>{open ? t("site.openNow") : t("site.closedNow")}</Badge>
          <h1 className="max-w-2xl text-4xl leading-tight font-extrabold sm:text-5xl">{r.name}</h1>
          <p className="mt-4 max-w-xl text-lg text-white/80">{r.tagline}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button size="xl" variant="accent" asChild><Link to="/menu">{r.website_ordering_enabled ? t("site.orderOnline") : t("site.viewMenu")}</Link></Button>
            <Button size="xl" variant="secondary" asChild><a href={`tel:${r.phone}`}><Phone /> {t("site.callUs")}</a></Button>
          </div>
        </Container>
      </section>
      <Container className="py-14">
        <div className="mb-6 flex items-end justify-between">
          <h2 className="text-2xl font-extrabold">{t("site.featured")}</h2>
          <Link to="/menu" className="text-sm font-semibold text-brand-800 hover:underline">{t("site.viewMenu")} →</Link>
        </div>
        {menu.isLoading ? <div className="grid gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72" />)}</div> : <ProductGrid products={featured} onPick={setPick} />}
      </Container>
      <Container className="grid gap-6 md:grid-cols-3">
        <InfoCard icon={<Clock />} title={t("site.hours")}><Hours r={r} /></InfoCard>
        <InfoCard icon={<Truck />} title={t("site.deliveryInfo")}><p className="text-sm text-ink-2">{r.delivery_info}</p></InfoCard>
        <InfoCard icon={<MapPin />} title={t("site.location")}>
          <p className="text-sm text-ink-2">{r.address}</p>
          <Link to="/contact" className="mt-2 inline-block text-sm font-semibold text-brand-800 hover:underline">{t("site.contact")} →</Link>
        </InfoCard>
      </Container>
      <ProductDialog product={pick} onClose={() => setPick(null)} />
    </>
  );
}

function InfoCard({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
      <div className="mb-3 flex items-center gap-2 text-brand-900 [&_svg]:size-5">{icon}<h3 className="font-bold text-ink">{title}</h3></div>
      {children}
    </div>
  );
}

function MenuPage({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const menu = useSiteMenu(slug);
  const { id } = useParams();
  const navigate = useNavigate();
  const [cat, setCat] = useState<number | "all">("all");
  const products = useMemo(() => (menu.data?.products ?? []).filter((p) => cat === "all" || p.category === cat), [menu.data, cat]);
  const routed = id ? menu.data?.products.find((p) => String(p.id) === id) ?? null : null;
  return (
    <Container className="py-10">
      <h1 className="mb-6 text-3xl font-extrabold">{t("site.menu")}</h1>
      <div className="scrollbar-thin mb-6 flex gap-2 overflow-x-auto">
        {[{ id: "all" as const, name: t("common.all") }, ...(menu.data?.categories ?? [])].map((c) => (
          <button key={c.id} onClick={() => setCat(c.id)}
            className={cn("shrink-0 rounded-full border px-4 py-2 text-sm font-semibold", cat === c.id ? "border-brand-900 bg-brand-900 text-white" : "border-line bg-surface")}>
            {c.name}
          </button>
        ))}
      </div>
      {menu.error ? <ErrorState error={menu.error} onRetry={() => menu.refetch()} /> : menu.isLoading ? <LoadingState /> :
        <ProductGrid products={products} onPick={(p) => navigate(`/menu/${p.id}`)} />}
      <ProductDialog product={routed} onClose={() => navigate("/menu")} />
    </Container>
  );
}

function CartPage({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  const { lines, setQty } = useSiteCart();
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="mb-6 text-3xl font-extrabold">{t("site.cart")}</h1>
      {lines.length === 0 ? (
        <EmptyState title={t("site.emptyCart")} action={<Button asChild><Link to="/menu">{t("site.continueShopping")}</Link></Button>} />
      ) : (
        <div className="rounded-xl border border-line bg-surface shadow-card">
          <ul className="divide-y divide-line">
            {lines.map((l) => (
              <li key={l.key} className="flex items-center gap-4 p-4">
                <DishImage src={l.image} name={l.name} station={l.station} className="size-16 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{l.name}</p>
                  <p className="text-xs text-muted">{[l.variantName, ...l.addonNames, l.note].filter(Boolean).join(" · ")}</p>
                  <p className="num mt-1 text-sm">{money(l.unitPrice * l.quantity)}</p>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="secondary" size="icon-sm" onClick={() => setQty(l.key, l.quantity - 1)} aria-label="−"><Minus /></Button>
                  <span className="num w-7 text-center">{l.quantity}</span>
                  <Button variant="secondary" size="icon-sm" onClick={() => setQty(l.key, l.quantity + 1)} aria-label="+"><Plus /></Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-line p-4">
            <span className="num text-lg font-semibold">{money(subtotal)}</span>
            {r.website_ordering_enabled ? (
              <Button size="lg" asChild><Link to="/checkout">{t("site.checkout")}</Link></Button>
            ) : (
              <span className="text-sm text-muted">{t("site.ordersDisabled")}</span>
            )}
          </div>
        </div>
      )}
    </Container>
  );
}

function CheckoutPage({ r, slug }: { r: PublicRestaurant; slug: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { lines, clear } = useSiteCart();
  const [type, setType] = useState<"takeaway" | "delivery">("takeaway");
  const [form, setForm] = useState({ name: "", phone: "", address: "", details: "", pickup: "", note: "" });
  const [key] = useState(uid());
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const fee = type === "delivery" ? Number(r.delivery_fee) : 0;
  const service = r.service_charge_dine_in_only ? 0 : (subtotal * Number(r.service_charge_rate)) / 100;
  const submit = useMutation({
    mutationFn: () => api.post<{ public_id: string }>(`/public/r/${slug}/orders/`, {
      order_type: type,
      items: lines.map((l) => ({ product_id: l.productId, variant_id: l.variantId, addon_ids: l.addonIds, quantity: l.quantity, note: l.note })),
      customer: { name: form.name, phone: form.phone },
      delivery: type === "delivery" ? { address: form.address, address_details: form.details } : undefined,
      pickup_time: type === "takeaway" && form.pickup ? new Date(form.pickup).toISOString() : null,
      note: form.note,
    }, { auth: false, idempotencyKey: key }),
    onSuccess: (o) => { clear(); navigate(`/order/${o.public_id}`, { replace: true }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!lines.length) return <Container className="py-10"><EmptyState title={t("site.emptyCart")} action={<Button asChild><Link to="/menu">{t("site.continueShopping")}</Link></Button>} /></Container>;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <Container className="grid max-w-5xl gap-8 py-10 md:grid-cols-[1fr_20rem]">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
        <h1 className="text-3xl font-extrabold">{t("site.checkout")}</h1>
        <Segmented value={type} onChange={setType} options={[{ value: "takeaway", label: t("site.takeaway") }, { value: "delivery", label: t("site.delivery") }]} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("pos.customerName")}>{(id) => <Input id={id} required value={form.name} onChange={set("name")} autoComplete="name" />}</Field>
          <Field label={t("pos.customerPhone")}>{(id) => <Input id={id} required type="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" />}</Field>
        </div>
        {type === "delivery" ? (
          <>
            <Field label={t("pos.deliveryAddress")}>{(id) => <Input id={id} required value={form.address} onChange={set("address")} autoComplete="street-address" />}</Field>
            <Field label={t("pos.addressDetails")}>{(id) => <Input id={id} value={form.details} onChange={set("details")} />}</Field>
          </>
        ) : (
          <Field label={t("site.pickupTime")}>{(id) => <Input id={id} type="datetime-local" value={form.pickup} onChange={set("pickup")} />}</Field>
        )}
        <Field label={t("common.note")}>{(id) => <Textarea id={id} value={form.note} onChange={set("note")} maxLength={500} />}</Field>
        <Button type="submit" size="xl" className="w-full" loading={submit.isPending}>{t("site.placeOrder")}</Button>
      </form>
      <aside className="h-fit space-y-2 rounded-xl border border-line bg-surface p-5 shadow-card">
        {lines.map((l) => <KeyValue key={l.key} label={`${l.quantity}× ${l.name}`} value={money(l.unitPrice * l.quantity)} className="text-xs" />)}
        <KeyValue label={t("common.subtotal")} value={money(subtotal)} className="border-t border-line pt-2" />
        {service > 0 && <KeyValue label={t("common.serviceCharge", { rate: Number(r.service_charge_rate) })} value={money(service)} />}
        {fee > 0 && <KeyValue label={t("common.deliveryFee")} value={money(fee)} />}
        <KeyValue label={t("common.total")} value={money(subtotal + fee + service)} strong />
      </aside>
    </Container>
  );
}

interface TrackedOrder { number: number; status: string; order_type: string; created_at: string; total: string; items: { name: string; quantity: number; line_total: string }[] }

function OrderStatusPage({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { publicId } = useParams();
  const q = useQuery({
    queryKey: ["site", "order", publicId],
    queryFn: () => api.get<TrackedOrder>(`/public/r/${slug}/orders/${publicId}/`, undefined, { auth: false }),
    refetchInterval: 20_000,
  });
  return (
    <Container className="max-w-xl py-14">
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} /> : q.data && (
        <div className="rounded-xl border border-line bg-surface p-6 text-center shadow-card">
          <CheckCircle2 className="mx-auto size-12 text-ok-600" />
          <h1 className="mt-3 text-2xl font-extrabold">{t("site.orderReceived")} {orderNo(q.data.number)}</h1>
          <p className="mt-2 text-sm text-muted">{t("site.orderReceivedHelp")}</p>
          <div className="mt-4 flex items-center justify-center gap-2"><span className="text-sm">{t("site.orderStatus")}:</span><StatusBadge status={q.data.status} /></div>
          <div className="mt-6 space-y-1.5 text-left">
            {q.data.items.map((i, idx) => <KeyValue key={idx} label={`${i.quantity}× ${i.name}`} value={money(i.line_total)} />)}
            <KeyValue label={t("common.total")} value={money(q.data.total)} strong className="border-t border-line pt-2" />
            <p className="pt-2 text-xs text-muted">{dateTime(q.data.created_at)}</p>
          </div>
        </div>
      )}
    </Container>
  );
}

function AboutPage({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  return (
    <Container className="max-w-3xl py-14">
      <h1 className="text-3xl font-extrabold">{t("site.about")}</h1>
      <p className="mt-6 text-lg leading-relaxed whitespace-pre-line text-ink-2">{r.about}</p>
      <h2 className="mt-10 text-xl font-extrabold">{t("site.deliveryInfo")}</h2>
      <p className="mt-3 text-ink-2">{r.delivery_info}</p>
    </Container>
  );
}

function GalleryPage({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  return (
    <Container className="py-14">
      <h1 className="mb-6 text-3xl font-extrabold">{t("site.gallery")}</h1>
      {r.gallery.length === 0 ? <EmptyState title={t("common.noResults")} /> : (
        <div className="columns-1 gap-4 sm:columns-2 lg:columns-3">
          {r.gallery.map((g) => (
            <figure key={g.id} className="mb-4 break-inside-avoid overflow-hidden rounded-xl">
              <img src={g.image} alt={g.caption} loading="lazy" className="w-full" />
              {g.caption && <figcaption className="bg-surface px-3 py-2 text-sm text-muted">{g.caption}</figcaption>}
            </figure>
          ))}
        </div>
      )}
    </Container>
  );
}

function ContactPage({ r }: { r: PublicRestaurant }) {
  const { t } = useTranslation();
  const lat = Number(r.latitude);
  const lng = Number(r.longitude);
  const hasMap = Number.isFinite(lat) && Number.isFinite(lng) && r.latitude !== null;
  return (
    <Container className="grid gap-8 py-14 md:grid-cols-2">
      <div>
        <h1 className="text-3xl font-extrabold">{t("site.contact")}</h1>
        <div className="mt-6 space-y-3 text-ink-2">
          <p className="flex items-center gap-2"><MapPin className="size-4" /> {r.address}</p>
          <p className="flex items-center gap-2"><Phone className="size-4" /> <a href={`tel:${r.phone}`} className="hover:underline">{r.phone}</a></p>
          <p className="flex items-center gap-2"><Mail className="size-4" /> <a href={`mailto:${r.email}`} className="hover:underline">{r.email}</a></p>
        </div>
        <h2 className="mt-8 mb-3 text-lg font-extrabold">{t("site.hours")}</h2>
        <div className="max-w-xs text-ink-2"><Hours r={r} /></div>
      </div>
      {hasMap && (
        <iframe
          title={t("site.location")}
          className="h-96 w-full rounded-xl border border-line"
          loading="lazy"
          src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.01},${lat - 0.006},${lng + 0.01},${lat + 0.006}&layer=mapnik&marker=${lat},${lng}`}
        />
      )}
    </Container>
  );
}

export default function SiteApp() {
  const { t } = useTranslation();
  const slug = useSiteSlug();
  const r = useRestaurant(slug.data);
  useEffect(() => setLanguage("guest", storedLanguage("guest")), []);
  useEffect(() => {
    if (!r.data) return;
    configureMoney(r.data.currency, r.data.currency_decimals);
    configureOrderPrefix(r.data.order_prefix);
    document.title = r.data.name;
  }, [r.data]);
  if (slug.isLoading || r.isLoading) return <LoadingState className="min-h-dvh" />;
  if (r.error || !r.data) return <ErrorState error={r.error ?? t("common.somethingWrong")} className="min-h-dvh" />;
  const s = slug.data!;
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <SiteHeader r={r.data} />
      <main className="flex-1">
        <Routes>
          <Route index element={<HomePage r={r.data} slug={s} />} />
          <Route path="menu" element={<MenuPage slug={s} />} />
          <Route path="menu/:id" element={<MenuPage slug={s} />} />
          <Route path="cart" element={<CartPage r={r.data} />} />
          <Route path="checkout" element={<CheckoutPage r={r.data} slug={s} />} />
          <Route path="order/:publicId" element={<OrderStatusPage slug={s} />} />
          <Route path="about" element={<AboutPage r={r.data} />} />
          <Route path="gallery" element={<GalleryPage r={r.data} />} />
          <Route path="contact" element={<ContactPage r={r.data} />} />
          <Route path="*" element={<Container className="py-20"><EmptyState title="404" action={<Button asChild><Link to="/">{t("site.home")}</Link></Button>} /></Container>} />
        </Routes>
      </main>
      <SiteFooter r={r.data} />
    </div>
  );
}
