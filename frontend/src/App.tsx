import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LoadingState } from "@/components/ui/states";
import { ApiError } from "@/lib/api";
import { RequireAuth, RequireModule } from "@/features/auth/guards";
import LoginPage from "@/features/auth/LoginPage";

const AdminLayout = lazy(() => import("@/features/admin/AdminLayout"));
const DashboardPage = lazy(() => import("@/features/admin/dashboard/DashboardPage"));
const OrdersPage = lazy(() => import("@/features/admin/orders/OrdersPage"));
const MenuPage = lazy(() => import("@/features/admin/menu/MenuPage"));
const TablesPage = lazy(() => import("@/features/admin/tables/TablesPage"));
const DeliveryPage = lazy(() => import("@/features/admin/delivery/DeliveryPage"));
const FinancePage = lazy(() => import("@/features/admin/finance/FinancePage"));
const InventoryPage = lazy(() => import("@/features/admin/inventory/InventoryPage"));
const StaffPage = lazy(() => import("@/features/admin/staff/StaffPage"));
const ReportsPage = lazy(() => import("@/features/admin/reports/ReportsPage"));
const SettingsPage = lazy(() => import("@/features/admin/settings/SettingsPage"));
const ReservationsPage = lazy(() => import("@/features/admin/reservations/ReservationsPage"));
const CustomersPage = lazy(() => import("@/features/admin/customers/CustomersPage"));
const PosPage = lazy(() => import("@/features/pos/PosPage"));
const KdsPage = lazy(() => import("@/features/kds/KdsPage"));
const QrApp = lazy(() => import("@/features/qr/QrApp"));
const SiteApp = lazy(() => import("@/features/site/SiteApp"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter>
          <Suspense fallback={<LoadingState className="min-h-dvh" />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth />}>
                <Route path="/admin" element={<AdminLayout />}>
                  <Route index element={<RequireModule module="dashboard"><DashboardPage /></RequireModule>} />
                  <Route path="orders" element={<RequireModule module="orders"><OrdersPage /></RequireModule>} />
                  <Route path="menu" element={<RequireModule module="menu"><MenuPage /></RequireModule>} />
                  <Route path="tables" element={<RequireModule module="tables"><TablesPage /></RequireModule>} />
                  <Route path="delivery" element={<RequireModule module="delivery"><DeliveryPage /></RequireModule>} />
                  <Route path="invoices" element={<RequireModule module="finance"><FinancePage /></RequireModule>} />
                  <Route path="inventory" element={<RequireModule module="inventory"><InventoryPage /></RequireModule>} />
                  <Route path="staff" element={<RequireModule module="staff"><StaffPage /></RequireModule>} />
                  <Route path="reports" element={<RequireModule module="reports"><ReportsPage /></RequireModule>} />
                  <Route path="settings" element={<RequireModule module="settings"><SettingsPage /></RequireModule>} />
                  <Route path="reservations" element={<RequireModule module="reservations"><ReservationsPage /></RequireModule>} />
                  <Route path="customers" element={<RequireModule module="orders"><CustomersPage /></RequireModule>} />
                </Route>
                <Route path="/pos" element={<RequireModule module="pos" standalone><PosPage /></RequireModule>} />
                <Route path="/kds" element={<RequireModule module="kitchen" standalone><KdsPage /></RequireModule>} />
              </Route>
              <Route path="/qr/:token/*" element={<QrApp />} />
              <Route path="/*" element={<SiteApp />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <Toaster position="top-right" richColors closeButton />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
