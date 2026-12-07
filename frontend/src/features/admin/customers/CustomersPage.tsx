import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { api, type Page } from "@/lib/api";
import { dateTime } from "@/lib/format";

interface Customer { id: number; name: string; phone: string; email: string; note: string; order_count: number; created_at: string;
  addresses: { id: number; label: string; address: string }[] }

export default function CustomersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [ordering, setOrdering] = useState("-created_at");
  const q = useQuery({ queryKey: ["customers", search, page, ordering], queryFn: () => api.get<Page<Customer>>("/customers/", { search, page, ordering }), placeholderData: (p) => p });
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("customers.title")} />
      <Card>
        <div className="border-b border-line p-3">
          <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(c) => c.id} page={page} total={q.data?.count} onPageChange={setPage}
          ordering={ordering} onOrderingChange={setOrdering} onRowClick={(c) => navigate(`/admin/orders?search=${encodeURIComponent(c.phone)}`)}
          columns={[
            { key: "name", header: t("common.name"), sortField: "name", cell: (c) => <span className="font-semibold text-ink">{c.name || "—"}</span> },
            { key: "phone", header: t("common.phone"), cell: (c) => <span className="num">{c.phone}</span> },
            { key: "addr", header: t("common.address"), cell: (c) => <span className="line-clamp-1 text-xs">{c.addresses[0]?.address ?? "—"}</span> },
            { key: "orders", header: t("customers.orders"), align: "right", cell: (c) => <span className="num">{c.order_count}</span> },
            { key: "created", header: t("common.date"), sortField: "created_at", cell: (c) => <span className="text-xs">{dateTime(c.created_at)}</span> },
          ]} />
      </Card>
    </div>
  );
}
