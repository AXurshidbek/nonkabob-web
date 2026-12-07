import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { setLanguage, storedLanguage } from "@/i18n";
import { api } from "@/lib/api";
import { configureMoney, configureOrderPrefix } from "@/lib/format";
import { useAuthStore, type SessionPayload } from "@/stores/auth";

export const SESSION_KEY = ["session"] as const;

/** Loads /auth/me for the signed-in staff member and applies restaurant + language preferences. */
export function useSession() {
  const access = useAuthStore((s) => s.access);
  const slug = useAuthStore((s) => s.restaurantSlug);
  const setSession = useAuthStore((s) => s.setSession);
  const query = useQuery({
    queryKey: [...SESSION_KEY, slug],
    queryFn: () => api.get<SessionPayload>("/auth/me/"),
    enabled: Boolean(access),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (!query.data) return;
    setSession(query.data);
    const r = query.data.restaurant;
    if (r) {
      configureMoney(r.currency, r.currency_decimals);
      configureOrderPrefix(r.order_prefix ?? "");
    }
    setLanguage("staff", storedLanguage("staff"));
  }, [query.data, setSession]);
  return query;
}
