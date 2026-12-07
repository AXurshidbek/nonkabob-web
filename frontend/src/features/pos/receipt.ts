import i18n from "@/i18n";
import { api } from "@/lib/api";
import { dateTime, money } from "@/lib/format";

interface Receipt {
  restaurant: { name: string; address: string; phone: string; legal_name: string };
  bill_number: number; table: string | null; order_numbers: number[]; created_at: string;
  lines: { name: string; variant: string; addons: string[]; quantity: number; unit_price: string; total: string }[];
  subtotal: string; discount: string; service_charge: string; service_charge_rate: string; tax: string;
  tax_rate: string; tax_inclusive: boolean; delivery_fee: string; total: string; paid: string; balance_due: string;
  payments: { method: string; amount: string; change: string; payer: string }[]; footer: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Prints an 80mm receipt through the browser print dialog (see backend printing adapter). */
export async function printBillReceipt(billId: number) {
  const r = await api.get<Receipt>(`/finance/bills/${billId}/receipt/`);
  const t = i18n.t.bind(i18n);
  const row = (l: string, v: string, bold = false) =>
    `<tr${bold ? ' class="b"' : ""}><td>${esc(l)}</td><td class="r">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${r.bill_number}</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  body { font: 12px/1.35 "IBM Plex Mono", ui-monospace, monospace; width: 72mm; margin: 0 auto; color: #000; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 2px; }
  .c { text-align: center; } .r { text-align: right; } .b td { font-weight: 700; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; } td { vertical-align: top; padding: 1px 0; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; } .s { font-size: 10px; color: #333; }
</style></head><body>
<h1>${esc(r.restaurant.name)}</h1>
<div class="c s">${esc(r.restaurant.legal_name || "")}<br>${esc(r.restaurant.address)}<br>${esc(r.restaurant.phone)}</div>
<hr>
<div>${esc(t("finance.billN", { n: r.bill_number }))}${r.table ? ` · ${esc(t("orders.tableN", { n: r.table }))}` : ""}</div>
<div class="s">${esc(dateTime(new Date().toISOString()))} · #${r.order_numbers.join(", #")}</div>
<hr><table>
${r.lines.map((l) => `<tr><td>${l.quantity}× ${esc(l.name)}${l.variant ? ` (${esc(l.variant)})` : ""}${l.addons.length ? `<div class="s">+ ${esc(l.addons.join(", "))}</div>` : ""}</td><td class="r">${esc(money(l.total, { bare: true }))}</td></tr>`).join("")}
</table><hr><table>
${row(t("common.subtotal"), money(r.subtotal))}
${Number(r.discount) ? row(t("common.discount"), `-${money(r.discount)}`) : ""}
${Number(r.service_charge) ? row(t("common.serviceCharge", { rate: Number(r.service_charge_rate) }), money(r.service_charge)) : ""}
${Number(r.delivery_fee) ? row(t("common.deliveryFee"), money(r.delivery_fee)) : ""}
${Number(r.tax) ? row(`${t("common.tax")} ${Number(r.tax_rate)}%${r.tax_inclusive ? " (incl.)" : ""}`, money(r.tax)) : ""}
${row(t("common.total"), money(r.total), true)}
${r.payments.map((p) => row(`${p.method}${p.payer ? ` · ${p.payer}` : ""}`, money(p.amount))).join("")}
${r.payments.filter((p) => Number(p.change)).map((p) => row(t("pos.changeDue"), money(p.change))).join("")}
${Number(r.balance_due) ? row(t("common.balanceDue"), money(r.balance_due), true) : ""}
</table><hr><div class="c">${esc(r.footer)}</div>
<script>window.onload=()=>{window.print();setTimeout(()=>window.close(),300)}</script>
</body></html>`;
  const w = window.open("", "_blank", "width=420,height=640");
  if (!w) throw new Error("Pop-up blocked: allow pop-ups to print receipts.");
  w.document.write(html);
  w.document.close();
}
