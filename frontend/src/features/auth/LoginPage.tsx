import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { UtensilsCrossed } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { LanguageSwitch } from "@/components/ui/misc";
import { setLanguage, storedLanguage } from "@/i18n";
import { api, ApiError, errorMessage } from "@/lib/api";
import { can, useAuthStore, type SessionPayload } from "@/stores/auth";

const schema = z.object({ username: z.string().min(1), password: z.string().min(1) });
type FormValues = z.infer<typeof schema>;

function landingFor(session: SessionPayload): string {
  if (can(session, "dashboard")) return "/admin";
  if (can(session, "pos")) return "/pos";
  if (can(session, "kitchen")) return "/kds";
  if (can(session, "orders")) return "/admin/orders";
  if (can(session, "delivery")) return "/admin/delivery";
  return "/admin";
}

export default function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { setTokens, setSession, setRestaurant } = useAuthStore();
  const [error, setError] = useState<string | null>(
    (location.state as { noMembership?: boolean } | null)?.noMembership ? t("auth.noMembership") : null,
  );
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) });

  useEffect(() => setLanguage("staff", storedLanguage("staff")), []);

  const onSubmit = async (values: FormValues) => {
    setError(null);
    try {
      const res = await api.post<{ access: string; refresh: string; session: SessionPayload }>(
        "/auth/login/", values, { auth: false },
      );
      setTokens(res.access, res.refresh);
      if (!res.session.employee) {
        setError(t("auth.noMembership"));
        return;
      }
      setRestaurant(res.session.restaurant!.slug);
      setSession(res.session);
      qc.clear();
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : landingFor(res.session), { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? t("auth.invalid") : errorMessage(e));
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-brand-900 text-white">
              <UtensilsCrossed className="size-4" />
            </div>
            <div>
              <p className="text-sm font-extrabold text-ink">Caravan RMS</p>
              <p className="text-xs text-muted">{t("auth.subtitle")}</p>
            </div>
          </div>
          <LanguageSwitch scope="staff" />
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="rounded-xl border border-line bg-surface p-6 shadow-card" noValidate>
          <h1 className="mb-5 text-xl font-extrabold text-ink">{t("auth.title")}</h1>
          <div className="space-y-4">
            <Field label={t("auth.username")} error={formState.errors.username && t("common.required")}>
              {(id) => <Input id={id} autoComplete="username" autoFocus {...register("username")} />}
            </Field>
            <Field label={t("auth.password")} error={formState.errors.password && t("common.required")}>
              {(id) => <Input id={id} type="password" autoComplete="current-password" {...register("password")} />}
            </Field>
            {error && (
              <p className="rounded-md bg-danger-50 px-3 py-2 text-sm text-danger-600" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
              {t("auth.submit")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
