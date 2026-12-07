import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface SessionPayload {
  user: { id: number; username: string; first_name: string; last_name: string; display_name: string;
    preferred_language: string; email: string | null; phone: string };
  restaurants: { slug: string; name: string }[];
  employee: { id: number; position: string; roles: string[]; is_owner: boolean } | null;
  restaurant?: {
    id: number; slug: string; name: string; logo: string | null; primary_color: string; accent_color: string;
    branch: string | null; currency: string; currency_decimals: number; service_charge_rate: string;
    service_charge_dine_in_only: boolean; default_delivery_fee: string; order_prefix: string;
    tax_rate: string; tax_inclusive: boolean; enabled_languages: string[];
  };
  modules?: string[];
  permissions?: Record<string, string[]>;
}

interface AuthState {
  access: string | null;
  refresh: string | null;
  restaurantSlug: string | null;
  session: SessionPayload | null;
  setTokens: (access: string, refresh: string) => void;
  setSession: (s: SessionPayload) => void;
  setRestaurant: (slug: string) => void;
  clear: () => void;
}

/*
 * Tokens are persisted so a POS/KDS terminal survives reloads. Access tokens are short-lived
 * and refresh tokens rotate + are blacklisted on logout.
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      access: null,
      refresh: null,
      restaurantSlug: null,
      session: null,
      setTokens: (access, refresh) => set({ access, refresh }),
      setSession: (session) =>
        set((s) => ({ session, restaurantSlug: s.restaurantSlug ?? session.restaurant?.slug ?? null })),
      setRestaurant: (restaurantSlug) => set({ restaurantSlug }),
      clear: () => set({ access: null, refresh: null, session: null }),
    }),
    { name: "rms-auth", partialize: (s) => ({ access: s.access, refresh: s.refresh, restaurantSlug: s.restaurantSlug }) },
  ),
);

export type Action = "read" | "create" | "update" | "delete";

export function can(session: SessionPayload | null, module: string, action: Action = "read"): boolean {
  return Boolean(session?.permissions?.[module]?.includes(action));
}

export function useCan() {
  const session = useAuthStore((s) => s.session);
  return (module: string, action: Action = "read") => can(session, module, action);
}
