import * as C from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  checked: boolean | "indeterminate";
  onCheckedChange?: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
  id?: string;
}

export function Checkbox({ checked, onCheckedChange, disabled, label, className, id }: Props) {
  return (
    <C.Root
      id={id}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onCheckedChange={(v) => onCheckedChange?.(v === true)}
      className={cn(
        "flex size-[18px] shrink-0 items-center justify-center rounded border border-line-strong bg-surface transition-colors data-[state=checked]:border-brand-900 data-[state=checked]:bg-brand-900 data-[state=indeterminate]:border-brand-900 data-[state=indeterminate]:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
    >
      <C.Indicator className="text-white">
        {checked === "indeterminate" ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
      </C.Indicator>
    </C.Root>
  );
}

export function Switch({ checked, onCheckedChange, disabled, label, id }: {
  checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; label?: string; id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-brand-900" : "bg-line-strong",
      )}
    >
      <span className={cn("size-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-4.5" : "translate-x-0.5")} />
    </button>
  );
}
