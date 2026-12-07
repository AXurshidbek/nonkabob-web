import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ProductSelection } from "@/components/menu/ProductOptions";
import { api } from "@/lib/api";
import type { MenuPayload } from "@/lib/types";
import { uid } from "@/lib/utils";

export interface PublicRestaurant {
  slug: string; name: string; tagline: string; about: string; delivery_info: string; logo: string | null;
  cover_image: string | null; primary_color: string; accent_color: string; phone: string; email: string;
  address: string; latitude: string | null; longitude: string | null; social_links: Record<string, string>;
  working_hours: { day: number; open: string; close: string; closed: boolean }[]; currency: string;
  currency_decimals: number; languages: string[]; default_language: string; service_charge_rate: string;
  service_charge_dine_in_only: boolean; delivery_fee: string; website_ordering_enabled: boolean; order_prefix: string;
  gallery: { id: number; image: string; caption: string }[];
}

/** Restaurant served by this website: verified custom domain first, then the configured default slug. */
export function useSiteSlug() {
  return useQuery({
    queryKey: ["site", "slug", window.location.hostname],
    queryFn: async () => {
      try {
        const r = await api.get<{ slug: string }>("/public/resolve-domain/", { host: window.location.hostname }, { auth: false });
        return r.slug;
      } catch {
        return (import.meta.env.VITE_DEFAULT_RESTAURANT as string | undefined) ?? "caravan-kitchen";
      }
    },
    staleTime: Infinity,
  });
}

export function useRestaurant(slug: string | undefined) {
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ["site", slug, "info", i18n.language],
    queryFn: () => api.get<PublicRestaurant>(`/public/r/${slug}/`, { lang: i18n.language }, { auth: false }),
    enabled: !!slug,
  });
}

export function useSiteMenu(slug: string | undefined) {
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ["site", slug, "menu", i18n.language],
    queryFn: () => api.get<MenuPayload>(`/public/r/${slug}/menu/`, { lang: i18n.language }, { auth: false }),
    enabled: !!slug,
  });
}

export interface SiteLine extends ProductSelection { key: string; productId: number; name: string; image: string | null; station: string }

interface SiteCart {
  lines: SiteLine[];
  add: (l: Omit<SiteLine, "key">) => void;
  setQty: (key: string, q: number) => void;
  clear: () => void;
}
export const useSiteCart = create<SiteCart>()(
  persist(
    (set) => ({
      lines: [],
      add: (l) => set((s) => ({ lines: [...s.lines, { ...l, key: uid() }] })),
      setQty: (key, q) => set((s) => ({ lines: s.lines.flatMap((l) => (l.key !== key ? [l] : q > 0 ? [{ ...l, quantity: q }] : [])) })),
      clear: () => set({ lines: [] }),
    }),
    { name: "rms-site-cart" },
  ),
);

export function isOpenNow(hours: PublicRestaurant["working_hours"], now = new Date()): boolean {
  const today = hours.find((h) => h.day === now.getDay());
  if (!today || today.closed) return false;
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return today.open <= today.close ? hm >= today.open && hm < today.close : hm >= today.open || hm < today.close;
}
