import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { EmptyState, ErrorState, Skeleton } from "./states";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Server ordering field; enables sort toggling. */
  sortField?: string;
  align?: "left" | "right" | "center";
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string | number;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  ordering?: string;
  onOrderingChange?: (o: string) => void;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (p: number) => void;
  dense?: boolean;
  className?: string;
}

export function DataTable<T>({ columns, rows, rowKey, isLoading, error, onRetry, empty, onRowClick, ordering,
  onOrderingChange, page = 1, pageSize = 25, total, onPageChange, dense, className }: Props<T>) {
  const { t } = useTranslation();
  const pages = total !== undefined ? Math.max(1, Math.ceil(total / pageSize)) : 1;

  const toggleSort = (field: string) => {
    if (!onOrderingChange) return;
    onOrderingChange(ordering === field ? `-${field}` : field);
  };

  return (
    <div className={cn("overflow-hidden", className)}>
      <div className="scrollbar-thin overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-canvas/60 text-left">
              {columns.map((c) => {
                const active = ordering?.replace("-", "") === c.sortField;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    className={cn(
                      "px-4 py-2.5 text-xs font-semibold whitespace-nowrap text-muted",
                      c.align === "right" && "text-right",
                      c.align === "center" && "text-center",
                      c.className,
                    )}
                  >
                    {c.sortField && onOrderingChange ? (
                      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => toggleSort(c.sortField!)}>
                        {c.header}
                        {active && (ordering?.startsWith("-") ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {isLoading &&
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3">
                      <Skeleton className="h-4 w-full max-w-32" />
                    </td>
                  ))}
                </tr>
              ))}
            {!isLoading &&
              !error &&
              rows?.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    "border-b border-line last:border-0",
                    onRowClick && "cursor-pointer hover:bg-canvas/70",
                  )}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        "px-4 align-middle text-ink-2",
                        dense ? "py-2" : "py-3",
                        c.align === "right" && "text-right",
                        c.align === "center" && "text-center",
                        c.className,
                      )}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {error ? <ErrorState error={error} onRetry={onRetry} /> : null}
      {!isLoading && !error && rows && rows.length === 0 && (empty ?? <EmptyState title={t("common.noResults")} />)}
      {onPageChange && total !== undefined && pages > 1 && (
        <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-muted">
          <span>{t("common.page", { page, pages })}</span>
          <div className="flex gap-1">
            <Button variant="secondary" size="icon-sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous">
              <ChevronLeft />
            </Button>
            <Button variant="secondary" size="icon-sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Next">
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
