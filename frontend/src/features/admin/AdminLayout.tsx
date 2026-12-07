import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, BookOpen, Building2, CalendarClock, ChartColumn, ChefHat, ChevronDown, Contact, FileText, LayoutDashboard,
  LogOut, Menu as MenuIcon, Monitor, Package, Search, Settings, Table2, Truck, Users, UtensilsCrossed, X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DropdownContent, DropdownItem, DropdownLabel, DropdownMenu, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { LanguageSwitch } from "@/components/ui/misc";
import { api, type Page } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useStaffLiveUpdates } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { can, useAuthStore } from "@/stores/auth";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  module: string;
  end?: boolean;
  badge?: "orders" | "inventory";
}

const NAV: NavItem[] = [
  { to: "/admin", label: "nav.dashboard", icon: LayoutDashboard, module: "dashboard", end: true },
  { to: "/admin/orders", label: "nav.orders", icon: BookOpen, module: "orders", badge: "orders" },
  { to: "/admin/menu", label: "nav.menu", icon: UtensilsCrossed, module: "menu" },
  { to: "/admin/tables", label: "nav.tables", icon: Table2, module: "tables" },
  { to: "/admin/delivery", label: "nav.delivery", icon: Truck, module: "delivery" },
  { to: "/admin/reservations", label: "nav.reservations", icon: CalendarClock, module: "reservations" },
  { to: "/admin/inventory", label: "nav.inventory", icon: Package, module: "inventory", badge: "inventory" },
  { to: "/admin/invoices", label: "nav.invoices", icon: FileText, module: "finance" },
  { to: "/admin/customers", label: "nav.customers", icon: Contact, module: "orders" },
  { to: "/admin/staff", label: "nav.staff", icon: Users, module: "staff" },
  { to: "/admin/reports", label: "nav.reports", icon: ChartColumn, module: "reports" },
  { to: "/admin/settings", label: "nav.settings", icon: Settings, module: "settings" },
];

function useNavCounts() {
  const session = useAuthStore((s) => s.session);
  const pending = useQuery({
    queryKey: ["orders", "nav-count"],
    queryFn: () => api.get<Page<unknown>>("/orders/", { status: "pending_approval,new", page_size: 1 }),
    enabled: can(session, "orders"),
    refetchInterval: 60_000,
  });
  const low = useQuery({
    queryKey: ["inventory", "low"],
    queryFn: () => api.get<unknown[]>("/inventory/stock/low/"),
    enabled: can(session, "inventory"),
    refetchInterval: 5 * 60_000,
  });
  return { orders: pending.data?.count ?? 0, inventory: low.data?.length ?? 0 };
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const session = useAuthStore((s) => s.session);
  const counts = useNavCounts();
  const r = session?.restaurant;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-3.5">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-900 text-white">
          {r?.logo ? <img src={r.logo} alt="" className="size-8 rounded-md object-cover" /> : <UtensilsCrossed className="size-4" />}
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-extrabold text-ink">{r?.name}</p>
          <p className="text-[11px] text-muted">Caravan RMS</p>
        </div>
      </div>
      <nav className="scrollbar-thin flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3" aria-label="Main">
        {NAV.filter((n) => can(session, n.module)).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-semibold transition-colors",
                isActive ? "bg-brand-900 text-white" : "text-ink-2 hover:bg-canvas hover:text-ink",
              )
            }
          >
            <n.icon className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t(n.label)}</span>
            {n.badge === "orders" && counts.orders > 0 && (
              <span className="num min-w-5 rounded-full bg-accent-600 px-1.5 text-center text-[10px] leading-5 font-semibold text-white">
                {counts.orders}
              </span>
            )}
            {n.badge === "inventory" && counts.inventory > 0 && <span className="size-1.5 rounded-full bg-accent-600" aria-label="low stock" />}
          </NavLink>
        ))}
      </nav>
      {(can(session, "pos") || can(session, "kitchen")) && (
        <div className="border-t border-line px-3 py-3">
          <p className="mb-2 px-1 text-[11px] font-semibold text-muted">{t("nav.liveTerminals")}</p>
          <div className="flex gap-1.5">
            {can(session, "pos") && (
              <Link to="/pos" className="flex flex-1 items-center gap-1.5 rounded-md border border-line px-2 py-1.5 text-[11px] font-semibold text-ink-2 hover:bg-canvas">
                <span className="size-1.5 rounded-full bg-ok-600" /> {t("nav.pos")} #1
              </Link>
            )}
            {can(session, "kitchen") && (
              <Link to="/kds" className="flex flex-1 items-center gap-1.5 rounded-md border border-line px-2 py-1.5 text-[11px] font-semibold text-ink-2 hover:bg-canvas">
                <span className="size-1.5 rounded-full bg-ok-600" /> {t("nav.kds")}
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface Notification { id: number; title: string; body: string; level: string; read_at: string | null; created_at: string }

function NotificationsMenu() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.get<Page<Notification>>("/notifications/", { page_size: 10 }),
    refetchInterval: 60_000,
  });
  const readAll = useMutation({
    mutationFn: () => api.post("/notifications/read-all/"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const unread = list.data?.results.filter((n) => !n.read_at).length ?? 0;
  return (
    <DropdownMenu>
      <DropdownTrigger asChild>
        <Button variant="secondary" size="icon" className="relative" aria-label={t("nav.notifications")}>
          <Bell />
          {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-accent-600" />}
        </Button>
      </DropdownTrigger>
      <DropdownContent className="w-80 p-0">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <p className="text-sm font-bold">{t("notifications.title")}</p>
          {unread > 0 && (
            <button className="text-xs font-semibold text-brand-800 hover:underline" onClick={() => readAll.mutate()}>
              {t("notifications.markAllRead")}
            </button>
          )}
        </div>
        <div className="scrollbar-thin max-h-80 overflow-y-auto">
          {list.data?.results.length ? (
            list.data.results.map((n) => (
              <div key={n.id} className={cn("border-b border-line px-3 py-2.5 last:border-0", !n.read_at && "bg-accent-50/50")}>
                <p className="text-[13px] font-semibold text-ink">{n.title}</p>
                {n.body && <p className="mt-0.5 text-xs text-muted">{n.body}</p>}
                <p className="mt-1 text-[11px] text-muted">{dateTime(n.created_at)}</p>
              </div>
            ))
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted">{t("notifications.empty")}</p>
          )}
        </div>
      </DropdownContent>
    </DropdownMenu>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = useAuthStore((s) => s.session);
  const { refresh, clear, setRestaurant } = useAuthStore();
  const [q, setQ] = useState("");

  const logout = async () => {
    try {
      await api.post("/auth/logout/", { refresh });
    } catch {
      /* token may already be invalid */
    }
    clear();
    navigate("/login");
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/admin/orders?search=${encodeURIComponent(q)}`);
  };
  const user = session?.user;
  const initials = (user?.display_name ?? "?").split(" ").map((p) => p[0]).join("").slice(0, 2);

  return (
    <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface px-3 sm:px-5">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onMenu} aria-label="Menu">
        <MenuIcon />
      </Button>
      {session?.restaurants && session.restaurants.length > 1 ? (
        <DropdownMenu>
          <DropdownTrigger asChild>
            <Button variant="secondary" size="sm" className="hidden sm:inline-flex">
              <Building2 /> {session.restaurant?.name} <ChevronDown />
            </Button>
          </DropdownTrigger>
          <DropdownContent align="start">
            {session.restaurants.map((r) => (
              <DropdownItem key={r.slug} onSelect={() => { setRestaurant(r.slug); window.location.assign("/admin"); }}>
                {r.name}
              </DropdownItem>
            ))}
          </DropdownContent>
        </DropdownMenu>
      ) : (
        <div className="hidden h-8 items-center gap-2 rounded-md border border-line px-3 text-xs font-semibold text-ink-2 sm:flex">
          <Building2 className="size-3.5" />
          {session?.restaurant?.branch ?? session?.restaurant?.name}
        </div>
      )}
      <form onSubmit={search} className="relative hidden max-w-sm flex-1 md:block" role="search">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("nav.searchPlaceholder")}
          className="h-8 w-full rounded-md border border-line bg-surface pr-3 pl-8 text-xs placeholder:text-muted focus:border-brand-700 focus:outline-none"
        />
      </form>
      <div className="ml-auto flex items-center gap-2">
        <LanguageSwitch scope="staff" />
        <NotificationsMenu />
        <DropdownMenu>
          <DropdownTrigger asChild>
            <button className="flex items-center gap-2 rounded-md py-1 pr-1 pl-1 hover:bg-canvas">
              <span className="flex size-8 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-900">
                {initials}
              </span>
              <span className="hidden text-left leading-tight sm:block">
                <span className="block text-xs font-bold text-ink">{user?.display_name}</span>
                <span className="block text-[11px] text-muted">{session?.employee?.position || session?.employee?.roles[0]}</span>
              </span>
            </button>
          </DropdownTrigger>
          <DropdownContent>
            <DropdownLabel>{session?.employee?.roles.join(", ")}</DropdownLabel>
            {can(session, "pos") && <DropdownItem icon={<Monitor />} onSelect={() => navigate("/pos")}>{t("nav.openPos")}</DropdownItem>}
            {can(session, "kitchen") && <DropdownItem icon={<ChefHat />} onSelect={() => navigate("/kds")}>{t("nav.openKds")}</DropdownItem>}
            <DropdownSeparator />
            <DropdownItem icon={<LogOut />} onSelect={logout} danger>
              {t("common.logout")}
            </DropdownItem>
          </DropdownContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

export default function AdminLayout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useStaffLiveUpdates([["orders"], ["dashboard"], ["notifications"], ["tables"], ["deliveries"]]);
  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="flex min-h-dvh">
      <aside className="no-print sticky top-0 hidden h-dvh w-56 shrink-0 border-r border-line bg-surface lg:block">
        <Sidebar />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-surface shadow-pop">
            <button className="absolute top-3 right-3 rounded p-1 text-muted" onClick={() => setOpen(false)} aria-label="Close">
              <X className="size-4" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setOpen(true)} />
        <main className="flex-1 px-3 py-5 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
