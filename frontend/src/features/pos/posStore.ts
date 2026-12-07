import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { OrderType, Station } from "@/lib/types";
import { uid } from "@/lib/utils";

export interface CartLine {
  key: string;
  productId: number;
  name: string;
  variantId: number | null;
  variantName: string;
  addonIds: number[];
  addonNames: string[];
  /** Display-only estimate; the server recalculates every price. */
  unitPrice: number;
  quantity: number;
  note: string;
  station: Station;
}

interface PosState {
  orderType: OrderType;
  tableId: number | null;
  tableNumber: string | null;
  customerName: string;
  customerPhone: string;
  address: string;
  addressDetails: string;
  courierId: number | null;
  pickupTime: string;
  note: string;
  discountPercent: number;
  lines: CartLine[];
  /** Held (draft) order being edited, if any. */
  draftOrderId: number | null;
  draftOrderNumber: number | null;
  idempotencyKey: string;
  setType: (t: OrderType) => void;
  setTable: (id: number | null, number: string | null) => void;
  patch: (p: Partial<PosState>) => void;
  add: (line: Omit<CartLine, "key" | "quantity"> & { quantity?: number }) => void;
  setQty: (key: string, qty: number) => void;
  setLineNote: (key: string, note: string) => void;
  remove: (key: string) => void;
  reset: () => void;
}

const empty = {
  tableId: null, tableNumber: null, customerName: "", customerPhone: "", address: "", addressDetails: "",
  courierId: null, pickupTime: "", note: "", discountPercent: 0, lines: [] as CartLine[], draftOrderId: null,
  draftOrderNumber: null,
};

const sameLine = (a: CartLine, b: Omit<CartLine, "key" | "quantity">) =>
  a.productId === b.productId && a.variantId === b.variantId && a.note === b.note &&
  a.addonIds.slice().sort().join() === b.addonIds.slice().sort().join();

export const usePosStore = create<PosState>()(
  persist(
    (set) => ({
      orderType: "dine_in",
      ...empty,
      idempotencyKey: uid(),
      setType: (orderType) => set({ orderType }),
      setTable: (tableId, tableNumber) => set({ tableId, tableNumber, orderType: "dine_in" }),
      patch: (p) => set(p),
      add: ({ quantity = 1, ...line }) =>
        set((s) => {
          const existing = s.lines.find((l) => sameLine(l, line));
          if (existing) {
            return { lines: s.lines.map((l) => (l === existing ? { ...l, quantity: l.quantity + quantity } : l)) };
          }
          return { lines: [...s.lines, { ...line, key: uid(), quantity }] };
        }),
      setQty: (key, qty) =>
        set((s) => ({
          lines: qty <= 0 ? s.lines.filter((l) => l.key !== key) : s.lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(qty, 999) } : l)),
        })),
      setLineNote: (key, note) => set((s) => ({ lines: s.lines.map((l) => (l.key === key ? { ...l, note } : l)) })),
      remove: (key) => set((s) => ({ lines: s.lines.filter((l) => l.key !== key) })),
      reset: () => set((s) => ({ ...empty, orderType: s.orderType, idempotencyKey: uid() })),
    }),
    { name: "rms-pos-cart", storage: createJSONStorage(() => sessionStorage) },
  ),
);

export function linesToPayload(lines: CartLine[]) {
  return lines.map((l) => ({
    product_id: l.productId,
    variant_id: l.variantId,
    addon_ids: l.addonIds,
    quantity: l.quantity,
    note: l.note,
  }));
}
