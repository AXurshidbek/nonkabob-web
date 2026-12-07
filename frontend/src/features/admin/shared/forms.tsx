import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Field, Input } from "@/components/ui/input";
import { LANGUAGES } from "@/i18n";
import { errorMessage } from "@/lib/api";

/** Mutation that toasts errors and invalidates the given query keys on success. */
export function useAction<TVars, TResult = unknown>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: { invalidate?: QueryKey[]; success?: string; onSuccess?: (r: TResult, v: TVars) => void } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      if (opts.success) toast.success(opts.success);
      opts.onSuccess?.(r, v);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** One input per supported language for a translated name. */
export function TranslationInputs({ value, onChange, label }: {
  value: Record<string, string>; onChange: (v: Record<string, string>) => void; label?: string;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="grid gap-3 sm:grid-cols-3">
      <legend className="mb-1.5 text-xs font-semibold text-ink-2">{label ?? t("menu.translations")}</legend>
      {LANGUAGES.map((l) => (
        <Field key={l.code} label={l.name}>
          {(id) => <Input id={id} value={value[l.code] ?? ""} onChange={(e) => onChange({ ...value, [l.code]: e.target.value })} />}
        </Field>
      ))}
    </fieldset>
  );
}

/** Turns "" into null for optional numeric/date payload fields. */
export const orNull = (v: string) => (v === "" ? null : v);

export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
