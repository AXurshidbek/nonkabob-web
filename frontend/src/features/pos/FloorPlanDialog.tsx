import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Combine, DoorClosed, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/misc";
import { QueryState } from "@/components/ui/states";
import { api, errorMessage } from "@/lib/api";
import { money } from "@/lib/format";
import type { DiningArea, Table } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/auth";

const STATUS_STYLE: Record<Table["status"], string> = {
  available: "border-line bg-surface hover:border-brand-700",
  occupied: "border-accent-600/40 bg-accent-50",
  reserved: "border-info-600/40 bg-info-50",
  cleaning: "border-warn-600/40 bg-warn-50",
};

export function FloorPlanDialog({ open, onOpenChange, selectedId, onSelect }: {
  open: boolean; onOpenChange: (v: boolean) => void; selectedId: number | null; onSelect: (t: Table) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const allowed = useCan();
  const [area, setArea] = useState<string>("all");
  const [mode, setMode] = useState<null | { kind: "transfer" | "merge"; source: Table }>(null);
  const areas = useQuery({ queryKey: ["tables", "areas"], queryFn: () => api.get<DiningArea[]>("/tables/areas/"), enabled: open });
  const tables = useQuery({ queryKey: ["tables", "list"], queryFn: () => api.get<Table[]>("/tables/tables/", { is_active: true }), enabled: open, refetchInterval: 20_000 });

  const act = useMutation({
    mutationFn: ({ table, path, body }: { table: Table; path: string; body?: unknown }) => api.post<Table>(`/tables/tables/${table.id}/${path}/`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tables"] });
      qc.invalidateQueries({ queryKey: ["pos"] });
      setMode(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const pick = (table: Table) => {
    if (mode) {
      if (table.id === mode.source.id) return setMode(null);
      act.mutate({ table: mode.source, path: mode.kind, body: { table: table.id } });
      return;
    }
    if (table.merged_into) return;
    onSelect(table);
    onOpenChange(false);
  };

  const selected = tables.data?.find((x) => x.id === selectedId);

  return (
    <Dialog open={open} onOpenChange={(v) => { setMode(null); onOpenChange(v); }} size="xl" title={t("pos.floorPlan")}
      description={mode ? `${mode.kind === "transfer" ? t("tables.transfer") : t("tables.merge")} — ${t("tables.targetTable")}` : undefined}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented value={area} onChange={setArea}
          options={[{ value: "all", label: t("common.all") }, ...(areas.data ?? []).map((a) => ({ value: String(a.id), label: a.name }))]} />
        {selected?.active_session && !mode && (
          <div className="flex flex-wrap gap-2">
            {allowed("tables", "update") && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setMode({ kind: "transfer", source: selected })}>
                  <ArrowRightLeft /> {t("pos.transferTable")} {selected.number}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setMode({ kind: "merge", source: selected })}>
                  <Combine /> {t("pos.mergeTable")}
                </Button>
              </>
            )}
            {Number(selected.active_session.balance_due) === 0 && (
              <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate({ table: selected, path: "close-session" })}>
                <DoorClosed /> {t("tables.closeSession")}
              </Button>
            )}
          </div>
        )}
        {mode && <Button size="sm" variant="ghost" onClick={() => setMode(null)}>{t("common.cancel")}</Button>}
      </div>
      <QueryState query={tables}>
        {(list) => (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-6">
            {list.filter((x) => area === "all" || String(x.area) === area).map((x) => {
              const disabled = mode ? (mode.kind === "transfer" ? !!x.active_session : !x.active_session) && x.id !== mode.source.id : false;
              return (
                <button
                  key={x.id}
                  type="button"
                  disabled={disabled || act.isPending}
                  onClick={() => pick(x)}
                  className={cn(
                    "relative flex aspect-[4/3] flex-col justify-between rounded-lg border-2 p-2.5 text-left transition-colors disabled:opacity-35",
                    STATUS_STYLE[x.status],
                    selectedId === x.id && "ring-2 ring-brand-900 ring-offset-1",
                  )}
                >
                  <div className="flex items-start justify-between">
                    <span className="num text-lg font-semibold text-ink">{x.number}</span>
                    <span className="text-[10px] text-muted">{x.seats}p</span>
                  </div>
                  <div className="text-[11px] leading-tight">
                    {x.merged_into_number ? (
                      <span className="font-semibold text-muted">→ {x.merged_into_number}</span>
                    ) : x.active_session ? (
                      <span className="num font-semibold text-accent-700">{money(x.active_session.total)}</span>
                    ) : (
                      <span className="font-semibold text-ink-2">{t(`status.${x.status}`)}</span>
                    )}
                  </div>
                  {x.status === "cleaning" && !mode && (
                    <span
                      role="button"
                      tabIndex={0}
                      title={t("tables.markAvailable")}
                      onClick={(e) => { e.stopPropagation(); act.mutate({ table: x, path: "status", body: { status: "available" } }); }}
                      className="absolute right-1.5 bottom-1.5 rounded bg-surface p-1 text-warn-600 shadow-card"
                    >
                      <Sparkles className="size-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </QueryState>
    </Dialog>
  );
}
