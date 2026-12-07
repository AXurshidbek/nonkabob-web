import i18n from "@/i18n";

const LOCALES: Record<string, string> = { en: "en-US", ru: "ru-RU", uz: "uz-Latn-UZ" };

let currency = "UZS";
let orderPrefix = "";

export function configureOrderPrefix(prefix: string) {
  orderPrefix = prefix;
}

/** 4083 → "#ORD-4083" using the restaurant's configured prefix. */
export function orderNo(n: number | string): string {
  return `#${orderPrefix}${n}`;
}

let decimals = 0;

export function configureMoney(code: string, fractionDigits: number) {
  currency = code;
  decimals = fractionDigits;
}

function locale() {
  return LOCALES[i18n.language] ?? "en-US";
}

/** 248000 → "248,000 UZS" (grouping follows the active language). */
export function money(value: string | number | null | undefined, opts: { bare?: boolean } = {}): string {
  const n = typeof value === "string" ? Number(value) : (value ?? 0);
  const body = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number.isFinite(n) ? n : 0);
  return opts.bare ? body : `${body} ${currency}`;
}

export function compactMoney(value: string | number): string {
  const n = Number(value);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function time(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(locale(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );
}

export function longDate(d = new Date()): string {
  return new Intl.DateTimeFormat(locale(), { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export function qty(value: string | number): string {
  return String(Number(value)).replace(/\.0+$/, "");
}
