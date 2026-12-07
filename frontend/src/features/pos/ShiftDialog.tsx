import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { KeyValue, Segmented } from "@/components/ui/misc";
import { LoadingState } from "@/components/ui/states";
import { api, errorMessage } from "@/lib/api";
import { dateTime, money } from "@/lib/format";
import type { Shift } from "@/lib/types";

export const SHIFT_KEY = ["shift", "current"] as const;

export function useCurrentShift() {
  return useQuery({ queryKey: SHIFT_KEY, queryFn: () => api.get<Shift | null>("/pos/shifts/current/"), refetchInterval: 60_000 });
}

export function ShiftDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const shift = useCurrentShift();
  const accounts = useQuery({
    queryKey: ["cash-accounts"],
    queryFn: () => api.get<{ id: number; name: string }[]>("/finance/cash-accounts/"),
    enabled: open && shift.data === null,
  });
  const [account, setAccount] = useState("");
  const [opening, setOpening] = useState("");
  const [moveKind, setMoveKind] = useState<"cash_in" | "cash_out">("cash_in");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveNote, setMoveNote] = useState("");
  const [counted, setCounted] = useState("");
  const [closed, setClosed] = useState<Shift | null>(null);

  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["shift"] });
    toast.success(msg);
  };
  const openShift = useMutation({
    mutationFn: () => api.post<Shift>("/pos/shifts/open/", { cash_account: Number(account || accounts.data?.[0]?.id), opening_balance: opening || "0", terminal: "POS #1" }),
    onSuccess: () => done(t("pos.shiftOpened")),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const move = useMutation({
    mutationFn: () => api.post(`/pos/shifts/${shift.data!.id}/cash/`, { kind: moveKind, amount: moveAmount, note: moveNote }),
    onSuccess: () => { setMoveAmount(""); setMoveNote(""); done(t("common.saved")); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const close = useMutation({
    mutationFn: () => api.post<Shift>(`/pos/shifts/${shift.data!.id}/close/`, { actual_cash: counted }),
    onSuccess: (s) => { setClosed(s); done(t("pos.shiftClosedOk")); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const s = shift.data;
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setClosed(null); onOpenChange(v); }} title={t("pos.shiftCash")} size="md">
      {shift.isLoading ? (
        <LoadingState />
      ) : closed ? (
        <div className="space-y-2">
          <p className="text-sm font-bold">{t("pos.shiftSummary")} #{closed.number}</p>
          <KeyValue label={t("pos.openingBalance")} value={money(closed.opening_balance)} />
          <KeyValue label={t("pos.cashSales")} value={money(closed.summary?.cash_sales)} />
          <KeyValue label={t("pos.cashRefunds")} value={money(closed.summary?.cash_refunds)} />
          <KeyValue label={t("pos.cashIn")} value={money(closed.summary?.cash_in)} />
          <KeyValue label={t("pos.cashOut")} value={money(closed.summary?.cash_out)} />
          <KeyValue label={t("pos.expectedCash")} value={money(closed.expected_cash)} strong />
          <KeyValue label={t("pos.countedCash")} value={money(closed.actual_cash)} strong />
          <KeyValue label={t("pos.difference")} value={money(closed.difference)} strong
            className={Number(closed.difference) < 0 ? "text-danger-600" : Number(closed.difference) > 0 ? "text-warn-600" : "text-ok-600"} />
        </div>
      ) : !s ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); openShift.mutate(); }}>
          <p className="text-sm text-muted">{t("pos.shiftClosed")}</p>
          {accounts.data && accounts.data.length > 1 && (
            <Field label={t("pos.terminal")}>
              {(id) => (
                <Select id={id} value={account} onChange={(e) => setAccount(e.target.value)}>
                  {accounts.data.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Field label={t("pos.openingBalance")}>
            {(id) => <Input id={id} className="num h-11" inputMode="decimal" required value={opening} onChange={(e) => setOpening(e.target.value.replace(/[^\d.]/g, ""))} />}
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={openShift.isPending}>{t("pos.openShift")}</Button>
        </form>
      ) : (
        <div className="space-y-5">
          <div className="space-y-1.5 rounded-lg bg-canvas p-3">
            <p className="mb-1 text-xs text-muted">#{s.number} · {s.opened_by_name} · {dateTime(s.opened_at)}</p>
            <KeyValue label={t("pos.openingBalance")} value={money(s.opening_balance)} />
            <KeyValue label={t("pos.cashSales")} value={money(s.summary?.cash_sales)} />
            <KeyValue label={t("pos.cashRefunds")} value={money(s.summary?.cash_refunds)} />
            <KeyValue label={t("pos.cashIn")} value={money(s.summary?.cash_in)} />
            <KeyValue label={t("pos.cashOut")} value={money(s.summary?.cash_out)} />
            <KeyValue label={t("pos.expectedCash")} value={money(s.summary?.expected_cash)} strong className="border-t border-line pt-1.5" />
            {s.summary?.payments_by_method.map((p) => (
              <KeyValue key={p.method__name} label={p.method__name} value={money(p.total)} className="text-xs" />
            ))}
          </div>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); move.mutate(); }}>
            <Segmented value={moveKind} onChange={setMoveKind} options={[{ value: "cash_in", label: t("pos.cashIn") }, { value: "cash_out", label: t("pos.cashOut") }]} />
            <div className="flex gap-2">
              <Input className="num w-36" inputMode="decimal" placeholder={t("common.amount")} required value={moveAmount} onChange={(e) => setMoveAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              <Input placeholder={t("common.reason")} required value={moveNote} onChange={(e) => setMoveNote(e.target.value)} />
              <Button type="submit" variant="secondary" loading={move.isPending}>{t("common.save")}</Button>
            </div>
          </form>
          <form className="space-y-2 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); close.mutate(); }}>
            <Field label={t("pos.countedCash")}>
              {(id) => <Input id={id} className="num h-11" inputMode="decimal" required value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))} />}
            </Field>
            <Button type="submit" variant="danger-outline" className="w-full" loading={close.isPending}>{t("pos.closeShift")}</Button>
          </form>
        </div>
      )}
    </Dialog>
  );
}
