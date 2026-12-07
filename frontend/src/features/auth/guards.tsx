import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { ApiError } from "@/lib/api";
import { can, useAuthStore } from "@/stores/auth";
import { useSession } from "./useSession";

export function RequireAuth() {
  const access = useAuthStore((s) => s.access);
  const location = useLocation();
  const session = useSession();
  if (!access) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (session.isLoading) return <LoadingState className="min-h-dvh" />;
  if (session.error) {
    if (session.error instanceof ApiError && session.error.status === 401) {
      return <Navigate to="/login" state={{ from: location.pathname }} replace />;
    }
    return <ErrorState error={session.error} onRetry={() => session.refetch()} className="min-h-dvh" />;
  }
  if (!session.data?.employee) return <Navigate to="/login" state={{ noMembership: true }} replace />;
  return <Outlet />;
}

/** Route-level guard: module must be enabled for the restaurant AND readable by the user. */
export function RequireModule({ module, children, standalone }: { module: string; children: ReactNode; standalone?: boolean }) {
  const session = useAuthStore((s) => s.session);
  if (!session) return <LoadingState />;
  if (!can(session, module, "read")) {
    return standalone ? (
      <div className="flex min-h-dvh items-center justify-center">
        <ForbiddenState />
      </div>
    ) : (
      <ForbiddenState />
    );
  }
  return <>{children}</>;
}
