import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/input";
import { money } from "@/lib/format";
import type { MenuProduct } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ProductSelection {
  variantId: number | null;
  variantName: string;
  addonIds: number[];
  addonNames: string[];
  quantity: number;
  note: string;
  unitPrice: number;
}

export function unitPriceOf(p: MenuProduct, variantId: number | null, addonIds: number[]): number {
  const variant = p.variants.find((v) => v.id === variantId);
  const discount = Number(p.discount_percent) || 0;
  const base = (Number(p.price) + Number(variant?.price_delta ?? 0)) * (1 - discount / 100);
  const addons = p.addons.filter((a) => addonIds.includes(a.id)).reduce((s, a) => s + Number(a.price), 0);
  return Math.round((base + addons) * 100) / 100;
}

export function defaultSelection(p: MenuProduct): ProductSelection {
  const v = p.variants.find((x) => x.is_default) ?? p.variants[0];
  return {
    variantId: v?.id ?? null, variantName: v?.name ?? "", addonIds: [], addonNames: [], quantity: 1, note: "",
    unitPrice: unitPriceOf(p, v?.id ?? null, []),
  };
}

export function needsOptions(p: MenuProduct) {
  return p.variants.length > 1 || p.addons.length > 0;
}

export function QtyStepper({ value, onChange, size = "md" }: { value: number; onChange: (n: number) => void; size?: "sm" | "md" }) {
  const btn = cn("flex items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-canvas active:bg-line",
    size === "sm" ? "size-7" : "size-10");
  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" className={btn} onClick={() => onChange(value - 1)} aria-label="−"><Minus className="size-3.5" /></button>
      <span className={cn("num text-center font-semibold", size === "sm" ? "w-6 text-xs" : "w-10 text-base")}>{value}</span>
      <button type="button" className={btn} onClick={() => onChange(value + 1)} aria-label="+"><Plus className="size-3.5" /></button>
    </div>
  );
}

/** Variant + add-ons + quantity + note picker. Calls onChange with the live selection. */
export function ProductOptions({ product, value, onChange, showNote = true }: {
  product: MenuProduct; value: ProductSelection; onChange: (s: ProductSelection) => void; showNote?: boolean;
}) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(value);
  const update = (patch: Partial<ProductSelection>) => {
    const next = { ...sel, ...patch };
    next.unitPrice = unitPriceOf(product, next.variantId, next.addonIds);
    next.addonNames = product.addons.filter((a) => next.addonIds.includes(a.id)).map((a) => a.name);
    next.variantName = product.variants.find((v) => v.id === next.variantId)?.name ?? "";
    setSel(next);
    onChange(next);
  };

  return (
    <div className="space-y-5">
      {product.variants.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{t("pos.chooseVariant")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {product.variants.map((v) => (
              <button
                type="button"
                key={v.id}
                role="radio"
                aria-checked={sel.variantId === v.id}
                onClick={() => update({ variantId: v.id })}
                className={cn(
                  "rounded-lg border px-3 py-2.5 text-left text-sm transition-colors",
                  sel.variantId === v.id ? "border-brand-900 bg-brand-50 font-semibold text-brand-900" : "border-line hover:bg-canvas",
                )}
              >
                {v.name}
                {Number(v.price_delta) !== 0 && (
                  <span className="num block text-xs text-muted">{Number(v.price_delta) > 0 ? "+" : ""}{money(v.price_delta)}</span>
                )}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {product.addons.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{t("pos.extras")}</legend>
          <div className="divide-y divide-line rounded-lg border border-line">
            {product.addons.map((a) => {
              const on = sel.addonIds.includes(a.id);
              return (
                <label key={a.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm">
                  <Checkbox checked={on} onCheckedChange={(c) => update({ addonIds: c ? [...sel.addonIds, a.id] : sel.addonIds.filter((x) => x !== a.id) })} />
                  <span className="flex-1">{a.name}</span>
                  <span className="num text-xs text-muted">{Number(a.price) ? `+${money(a.price)}` : ""}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      {showNote && (
        <Textarea
          className="min-h-16"
          placeholder={t("pos.itemNote")}
          value={sel.note}
          maxLength={255}
          onChange={(e) => update({ note: e.target.value })}
        />
      )}
      <div className="flex items-center justify-between">
        <QtyStepper value={sel.quantity} onChange={(n) => update({ quantity: Math.max(1, Math.min(n, 99)) })} />
        <span className="num text-lg font-semibold text-ink">{money(sel.unitPrice * sel.quantity)}</span>
      </div>
    </div>
  );
}
