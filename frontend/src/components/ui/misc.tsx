import { ChevronRight, CookingPot, CupSoda, Flame, IceCreamCone, Salad, Soup, UtensilsCrossed } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LANGUAGES, setLanguage, type Lang, type LangScope } from "@/i18n";
import { cn } from "@/lib/utils";

export function PageHeader({ title, breadcrumb, actions, className }: {
  title: ReactNode; breadcrumb?: ReactNode[]; actions?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        {breadcrumb && (
          <nav className="mb-1 flex items-center gap-1 text-xs text-muted" aria-label="Breadcrumb">
            {breadcrumb.map((b, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <ChevronRight className="size-3" />}
                <span className={i === breadcrumb.length - 1 ? "font-semibold text-ink-2" : ""}>{b}</span>
              </span>
            ))}
          </nav>
        )}
        <h1 className="text-[22px] leading-tight font-extrabold tracking-tight text-ink">{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  size?: "sm" | "md";
  className?: string;
  "aria-label"?: string;
}

/** Pill segmented control (POS order type, language switcher). */
export function Segmented<T extends string>({ value, onChange, options, size = "md", className, ...rest }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={rest["aria-label"]} className={cn("inline-flex rounded-md border border-line bg-surface p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[5px] font-semibold transition-colors disabled:opacity-40",
            size === "sm" ? "px-2 py-1 text-[11px]" : "px-3 py-1.5 text-xs",
            value === o.value ? "bg-brand-900 text-white" : "text-ink-2 hover:bg-canvas",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function LanguageSwitch({ scope, available, className }: { scope: LangScope; available?: string[]; className?: string }) {
  const { i18n } = useTranslation();
  const langs = LANGUAGES.filter((l) => !available || available.includes(l.code));
  return (
    <Segmented
      size="sm"
      aria-label="Language"
      className={className}
      value={i18n.language as Lang}
      onChange={(v) => setLanguage(scope, v)}
      options={langs.map((l) => ({ value: l.code, label: l.label }))}
    />
  );
}

const CATEGORY_ICONS: Record<string, typeof Soup> = {
  soup: Soup, flame: Flame, "cooking-pot": CookingPot, salad: Salad, "cup-soda": CupSoda, "cake-slice": IceCreamCone,
};

export function CategoryIcon({ name, className }: { name?: string; className?: string }) {
  const Icon = (name && CATEGORY_ICONS[name]) || UtensilsCrossed;
  return <Icon className={cn("size-4", className)} />;
}

const STATION_TINTS: Record<string, string> = {
  main: "from-[#f3e7d3] to-[#e7d2b0] text-[#8a5a1c]",
  grill: "from-[#f6ddd0] to-[#e9bba3] text-accent-700",
  bar: "from-[#dcefe9] to-[#bfe0d6] text-brand-800",
  dessert: "from-[#f3e3ea] to-[#e6c6d3] text-[#8b3a5c]",
};

/** Product photo, or a tinted placeholder with the dish initial when none was uploaded. */
export function DishImage({ src, name, station, className }: { src?: string | null; name: string; station?: string; className?: string }) {
  if (src) {
    return <img src={src} alt={name} loading="lazy" className={cn("object-cover", className)} />;
  }
  return (
    <div
      aria-hidden
      className={cn(
        "flex items-center justify-center bg-gradient-to-br font-extrabold",
        STATION_TINTS[station ?? "main"] ?? STATION_TINTS.main,
        className,
      )}
    >
      <span className="text-[2em] leading-none opacity-80">{name.slice(0, 1)}</span>
    </div>
  );
}

export function StatCard({ label, value, badge, className, hint }: {
  label: ReactNode; value: ReactNode; badge?: ReactNode; className?: string; hint?: ReactNode;
}) {
  return (
    <div className={cn("rounded-lg border border-line bg-surface px-4 py-3.5 shadow-card", className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-ink-2">{label}</p>
        {badge}
      </div>
      <p className="num mt-2 text-[22px] leading-none font-semibold text-ink">{value}</p>
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function KeyValue({ label, value, strong, className }: { label: ReactNode; value: ReactNode; strong?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 text-sm", strong && "font-bold text-ink", className)}>
      <span className={strong ? "" : "text-ink-2"}>{label}</span>
      <span className="num text-right">{value}</span>
    </div>
  );
}
