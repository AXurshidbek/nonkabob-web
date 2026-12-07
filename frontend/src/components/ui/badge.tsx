import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold leading-4",
  {
    variants: {
      tone: {
        neutral: "bg-canvas text-ink-2 border border-line",
        info: "bg-info-50 text-info-600",
        warn: "bg-warn-50 text-warn-600",
        ok: "bg-ok-50 text-ok-600",
        danger: "bg-danger-50 text-danger-600",
        accent: "bg-accent-50 text-accent-600",
        brand: "bg-brand-50 text-brand-800",
        slate: "bg-[#e8eef3] text-[#41566b]",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

type Tone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

const STATUS_TONES: Record<string, Tone> = {
  draft: "neutral", pending_approval: "accent", new: "info", confirmed: "brand", preparing: "warn", ready: "ok",
  completed: "slate", cancelled: "danger", open: "info", partially_paid: "warn", paid: "ok", void: "neutral",
  available: "ok", occupied: "accent", reserved: "info", cleaning: "warn", pending: "neutral", assigned: "info",
  picked_up: "slate", delivered: "ok", failed: "danger", ordered: "info", received: "ok", seated: "ok",
  no_show: "danger", dispatched: "slate",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={STATUS_TONES[status] ?? "neutral"} className={className}>
      {t(`status.${status}`, { defaultValue: status })}
    </Badge>
  );
}

export function ChangeBadge({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return null;
  const up = value >= 0;
  return (
    <Badge tone={up ? "ok" : "danger"} className="num">
      {up ? "+" : ""}
      {value}%
    </Badge>
  );
}
