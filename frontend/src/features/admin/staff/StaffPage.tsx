import { useQuery } from "@tanstack/react-query";
import { Lock, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { PageHeader, Segmented } from "@/components/ui/misc";
import { LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Page } from "@/lib/api";
import type { Employee, ModuleInfo, Role } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAuthStore, useCan } from "@/stores/auth";
import { useAction } from "../shared/forms";

const ACTIONS = ["read", "create", "update", "delete"] as const;
const KEYS = { roles: ["staff", "roles"], employees: ["staff", "employees"], catalog: ["staff", "catalog"] };

function useCatalog() {
  return useQuery({ queryKey: KEYS.catalog, queryFn: () => api.get<ModuleInfo[]>("/staff/permission-catalog/") });
}
function useRoles() {
  return useQuery({ queryKey: KEYS.roles, queryFn: () => api.get<Page<Role>>("/staff/roles/", { page_size: 200 }) });
}

/** Read / Create / Update / Delete / All matrix over every module in the catalog. */
function PermissionMatrix({ modules, value, onChange, readOnly }: {
  modules: ModuleInfo[]; value: Set<string>; onChange: (v: Set<string>) => void; readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const toggle = (codes: string[], on: boolean) => {
    const next = new Set(value);
    codes.forEach((c) => (on ? next.add(c) : next.delete(c)));
    onChange(next);
  };
  const colState = (a: string) => {
    const codes = modules.filter((m) => m.actions.includes(a)).map((m) => `${m.code}.${a}`);
    const n = codes.filter((c) => value.has(c)).length;
    return { codes, state: n === 0 ? false : n === codes.length ? true : ("indeterminate" as const) };
  };
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-muted">
            <th scope="col" className="px-4 py-2.5 text-left font-semibold">{t("staff.module")}</th>
            {ACTIONS.map((a) => {
              const c = colState(a);
              return (
                <th key={a} scope="col" className="w-20 px-2 py-2.5 text-center font-semibold">
                  <div className="flex flex-col items-center gap-1">
                    {t(`staff.${a}`)}
                    {!readOnly && <Checkbox checked={c.state} onCheckedChange={(on) => toggle(c.codes, on)} label={`${t(`staff.${a}`)} — ${t("common.all")}`} />}
                  </div>
                </th>
              );
            })}
            <th scope="col" className="w-20 px-2 py-2.5 text-center font-semibold">{t("staff.allCol")}</th>
          </tr>
        </thead>
        <tbody>
          {modules.map((m) => {
            const codes = m.actions.map((a) => `${m.code}.${a}`);
            const n = codes.filter((c) => value.has(c)).length;
            const all = n === 0 ? false : n === codes.length ? true : ("indeterminate" as const);
            return (
              <tr key={m.code} className={cn("border-b border-line last:border-0", !m.is_enabled && "opacity-55")}>
                <td className="px-4 py-2.5">
                  <span className="font-semibold text-ink">{t(`moduleNames.${m.code}`, { defaultValue: m.name })}</span>
                  {!m.is_enabled && <span className="ml-2 text-xs text-muted">({t("staff.moduleDisabled")})</span>}
                </td>
                {ACTIONS.map((a) => (
                  <td key={a} className="px-2 py-2.5 text-center">
                    {m.actions.includes(a) ? (
                      <span className="inline-flex"><Checkbox checked={value.has(`${m.code}.${a}`)} disabled={readOnly}
                        onCheckedChange={(on) => toggle([`${m.code}.${a}`], on)} label={`${m.name} ${a}`} /></span>
                    ) : <span className="text-line-strong">—</span>}
                  </td>
                ))}
                <td className="px-2 py-2.5 text-center">
                  <span className="inline-flex"><Checkbox checked={all} disabled={readOnly} onCheckedChange={(on) => toggle(codes, on)} label={`${m.name} ${t("staff.allCol")}`} /></span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RolesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const catalog = useCatalog();
  const roles = useRoles();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [newRole, setNewRole] = useState<{ name: string; code: string; description: string } | null>(null);
  const [del, setDel] = useState(false);
  const role = roles.data?.results.find((r) => r.id === selectedId) ?? roles.data?.results[0];
  useEffect(() => { if (role) setPerms(new Set(role.permissions)); }, [role]);
  const dirty = role && !role.is_owner && (perms.size !== role.permissions.length || role.permissions.some((p) => !perms.has(p)));
  const save = useAction(() => api.put(`/staff/roles/${role!.id}/permissions/`, { permissions: [...perms] }),
    { invalidate: [KEYS.roles], success: t("staff.savedPermissions") });
  const create = useAction(() => api.post<Role>("/staff/roles/", newRole), {
    invalidate: [KEYS.roles], success: t("common.saved"), onSuccess: (r) => { setNewRole(null); setSelectedId(r.id); } });
  const remove = useAction(() => api.delete(`/staff/roles/${role!.id}/`), {
    invalidate: [KEYS.roles], success: t("common.deleted"), onSuccess: () => { setDel(false); setSelectedId(null); } });
  if (roles.isLoading || catalog.isLoading) return <LoadingState />;
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <Card className="h-fit">
        <CardHeader title={t("staff.roles")} actions={can("staff", "create") &&
          <Button size="xs" variant="secondary" onClick={() => setNewRole({ name: "", code: "", description: "" })}><Plus /> {t("staff.newRole")}</Button>} />
        <ul className="px-2 pb-2">
          {roles.data?.results.map((r) => (
            <li key={r.id}>
              <button onClick={() => setSelectedId(r.id)} className={cn("flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm",
                role?.id === r.id ? "bg-brand-50 font-semibold text-brand-900" : "hover:bg-canvas")}>
                <span className="flex items-center gap-2">{r.is_owner && <ShieldCheck className="size-4" />}{r.name}</span>
                <span className="num text-xs text-muted">{r.employee_count}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {role && catalog.data && (
        <Card>
          <CardHeader title={`${t("staff.matrix")} · ${role.name}`} subtitle={role.is_owner ? t("staff.ownerFullAccess") : role.description}
            actions={<>
              {role.is_system && <Badge>{t("staff.system")}</Badge>}
              {!role.is_system && can("staff", "delete") && <Button size="sm" variant="danger-outline" onClick={() => setDel(true)}><Trash2 /></Button>}
              {!role.is_owner && can("staff", "update") && <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(undefined)}>{t("common.save")}</Button>}
            </>} />
          {role.is_owner ? (
            <div className="flex items-center gap-2 px-5 pb-5 text-sm text-muted"><Lock className="size-4" /> {t("staff.ownerFullAccess")}</div>
          ) : (
            <PermissionMatrix modules={catalog.data} value={perms} onChange={setPerms} readOnly={!can("staff", "update")} />
          )}
        </Card>
      )}
      <Dialog open={!!newRole} onOpenChange={(v) => !v && setNewRole(null)} size="sm" title={t("staff.newRole")}
        footer={<Button type="submit" form="role-form" loading={create.isPending}>{t("common.create")}</Button>}>
        {newRole && (
          <form id="role-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
            <Field label={t("common.name")}>{(id) => <Input id={id} required value={newRole.name}
              onChange={(e) => setNewRole({ ...newRole, name: e.target.value, code: newRole.code || "" })} />}</Field>
            <Field label={t("common.code")} hint="a-z, 0-9, _">{(id) => <Input id={id} required pattern="[a-z0-9_]+" value={newRole.code}
              onChange={(e) => setNewRole({ ...newRole, code: e.target.value.toLowerCase() })} />}</Field>
            <Field label={t("common.description")}>{(id) => <Input id={id} value={newRole.description} onChange={(e) => setNewRole({ ...newRole, description: e.target.value })} />}</Field>
          </form>
        )}
      </Dialog>
      <ConfirmDialog open={del} onOpenChange={setDel} title={role?.name} danger confirmLabel={t("common.delete")} loading={remove.isPending} onConfirm={() => remove.mutate(undefined)} />
    </div>
  );
}

interface EmployeeForm { username: string; password: string; first_name: string; last_name: string; email: string; phone: string;
  position: string; branch: number | null; role_ids: number[] }

function EmployeeDialog({ employee, open, onClose }: { employee: Employee | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const roles = useRoles();
  const branches = useQuery({ queryKey: ["settings", "branches"], queryFn: () => api.get<Page<{ id: number; name: string }>>("/settings/branches/"), enabled: can("settings") });
  const [form, setForm] = useState<EmployeeForm>({ username: "", password: "", first_name: "", last_name: "", email: "", phone: "", position: "", branch: null, role_ids: [] });
  useEffect(() => {
    if (!open) return;
    setForm(employee ? {
      username: employee.user.username, password: "", first_name: employee.user.first_name, last_name: employee.user.last_name,
      email: employee.user.email ?? "", phone: employee.phone, position: employee.position, branch: employee.branch, role_ids: employee.roles.map((r) => r.id),
    } : { username: "", password: "", first_name: "", last_name: "", email: "", phone: "", position: "", branch: null, role_ids: [] });
  }, [open, employee]);
  const save = useAction(() => {
    if (employee) {
      const { first_name, last_name, email, phone, position, branch, role_ids } = form;
      return api.patch(`/staff/employees/${employee.id}/`, { first_name, last_name, email, phone, position, branch, role_ids });
    }
    return api.post("/staff/employees/", form);
  }, { invalidate: [KEYS.employees, KEYS.roles], success: t("common.saved"), onSuccess: onClose });
  const set = <K extends keyof EmployeeForm>(k: K) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title={employee ? employee.user.display_name : t("staff.newEmployee")}
      footer={<Button type="submit" form="emp-form" loading={save.isPending}>{t("common.save")}</Button>}>
      <form id="emp-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label={t("staff.firstName")}>{(id) => <Input id={id} required value={form.first_name} onChange={set("first_name")} />}</Field>
        <Field label={t("staff.lastName")}>{(id) => <Input id={id} value={form.last_name} onChange={set("last_name")} />}</Field>
        <Field label={t("staff.username")}>{(id) => <Input id={id} required disabled={!!employee} autoComplete="off" value={form.username} onChange={set("username")} />}</Field>
        {!employee && <Field label={t("staff.password")}>{(id) => <Input id={id} required type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={set("password")} />}</Field>}
        <Field label={t("common.phone")}>{(id) => <Input id={id} type="tel" value={form.phone} onChange={set("phone")} />}</Field>
        <Field label={t("common.email")}>{(id) => <Input id={id} type="email" value={form.email} onChange={set("email")} />}</Field>
        <Field label={t("staff.position")}>{(id) => <Input id={id} value={form.position} onChange={set("position")} />}</Field>
        {branches.data && (
          <Field label={t("staff.branch")}>{(id) => (
            <Select id={id} value={form.branch ?? ""} onChange={(e) => setForm({ ...form, branch: e.target.value ? Number(e.target.value) : null })}>
              <option value="">—</option>
              {branches.data.results.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}</Field>
        )}
        <fieldset className="sm:col-span-2">
          <legend className="mb-2 text-xs font-semibold text-ink-2">{t("staff.role")}</legend>
          <div className="flex flex-wrap gap-2">
            {roles.data?.results.map((r) => {
              const on = form.role_ids.includes(r.id);
              return (
                <button type="button" key={r.id} onClick={() => setForm({ ...form, role_ids: on ? form.role_ids.filter((x) => x !== r.id) : [...form.role_ids, r.id] })}
                  className={cn("rounded-full border px-3 py-1 text-xs font-semibold", on ? "border-brand-900 bg-brand-900 text-white" : "border-line")} aria-pressed={on}>
                  {r.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}

function OverridesDialog({ employee, onClose }: { employee: Employee | null; onClose: () => void }) {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const [value, setValue] = useState<Record<string, boolean>>({});
  useEffect(() => setValue(employee?.overrides ?? {}), [employee]);
  const save = useAction(() => api.put(`/staff/employees/${employee!.id}/overrides/`, { overrides: value }),
    { invalidate: [KEYS.employees], success: t("staff.savedPermissions"), onSuccess: onClose });
  const setOne = (code: string, v: "inherit" | "allow" | "deny") => {
    const next = { ...value };
    if (v === "inherit") delete next[code]; else next[code] = v === "allow";
    setValue(next);
  };
  return (
    <Dialog open={!!employee} onOpenChange={(v) => !v && onClose()} size="lg" title={`${t("staff.overrides")} · ${employee?.user.display_name ?? ""}`}
      description={t("staff.overridesHelp")} footer={<Button loading={save.isPending} onClick={() => save.mutate(undefined)}>{t("common.save")}</Button>}>
      <div className="space-y-3">
        {catalog.data?.map((m) => (
          <div key={m.code} className="rounded-lg border border-line p-3">
            <p className="mb-2 text-sm font-bold">{t(`moduleNames.${m.code}`, { defaultValue: m.name })}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {m.actions.map((a) => {
                const code = `${m.code}.${a}`;
                const cur = code in value ? (value[code] ? "allow" : "deny") : "inherit";
                return (
                  <div key={a} className="flex items-center justify-between gap-2 text-sm">
                    <span>{t(`staff.${a}` as "staff.read")}</span>
                    <Segmented size="sm" value={cur} onChange={(v) => setOne(code, v)} aria-label={code}
                      options={[{ value: "inherit", label: t("staff.inherit") }, { value: "allow", label: t("staff.allow") }, { value: "deny", label: t("staff.deny") }]} />
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function EmployeesTab() {
  const { t } = useTranslation();
  const can = useCan();
  const me = useAuthStore((s) => s.session?.employee?.id);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Employee | null>(null);
  const [creating, setCreating] = useState(false);
  const [overrides, setOverrides] = useState<Employee | null>(null);
  const q = useQuery({ queryKey: [...KEYS.employees, page, search], queryFn: () => api.get<Page<Employee>>("/staff/employees/", { page, search }), placeholderData: (p) => p });
  const toggle = useAction((e: Employee) => api.post(`/staff/employees/${e.id}/${e.is_active ? "deactivate" : "activate"}/`), { invalidate: [KEYS.employees], success: t("common.saved") });
  const total = useMemo(() => q.data?.count ?? 0, [q.data]);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <Input className="max-w-xs" placeholder={t("common.search")} aria-label={t("common.search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <span className="text-xs text-muted">{t("staff.employeeCount", { count: total })}</span>
        {can("staff", "create") && <Button className="ml-auto" onClick={() => setCreating(true)}><Plus /> {t("staff.newEmployee")}</Button>}
      </div>
      <DataTable rows={q.data?.results} isLoading={q.isLoading} error={q.error} rowKey={(e) => e.id} page={page} total={q.data?.count} onPageChange={setPage}
        onRowClick={can("staff", "update") ? setEdit : undefined}
        columns={[
          { key: "name", header: t("common.name"), cell: (e) => <div><p className="font-semibold text-ink">{e.user.display_name}</p><p className="text-xs">@{e.user.username}</p></div> },
          { key: "position", header: t("staff.position"), cell: (e) => e.position || "—" },
          { key: "roles", header: t("staff.role"), cell: (e) => <div className="flex flex-wrap gap-1">{e.roles.map((r) => <Badge key={r.id} tone={r.is_owner ? "brand" : "neutral"}>{r.name}</Badge>)}</div> },
          { key: "phone", header: t("common.phone"), cell: (e) => e.phone || e.user.phone || "—" },
          { key: "ov", header: t("staff.overrides"), cell: (e) => Object.keys(e.overrides).length || "—" },
          { key: "status", header: t("common.status"), cell: (e) => <Badge tone={e.is_active ? "ok" : "neutral"}>{e.is_active ? t("common.active") : t("common.inactive")}</Badge> },
          { key: "x", header: "", align: "right", cell: (e) => can("staff", "update") && (
            <div className="flex justify-end gap-1" onClick={(ev) => ev.stopPropagation()}>
              <Button size="xs" variant="secondary" onClick={() => setOverrides(e)}>{t("staff.permissions")}</Button>
              {e.id !== me && <Button size="xs" variant={e.is_active ? "danger-outline" : "secondary"} onClick={() => toggle.mutate(e)}>{e.is_active ? t("staff.deactivate") : t("staff.activate")}</Button>}
            </div>
          ) },
        ]} />
      <EmployeeDialog open={creating || !!edit} employee={edit} onClose={() => { setEdit(null); setCreating(false); }} />
      <OverridesDialog employee={overrides} onClose={() => setOverrides(null)} />
    </Card>
  );
}

export default function StaffPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title={t("staff.title")} />
      <Tabs defaultValue="employees">
        <TabsList>
          <TabsTrigger value="employees">{t("staff.employees")}</TabsTrigger>
          <TabsTrigger value="roles">{t("staff.roles")}</TabsTrigger>
        </TabsList>
        <TabsContent value="employees"><EmployeesTab /></TabsContent>
        <TabsContent value="roles"><RolesTab /></TabsContent>
      </Tabs>
    </div>
  );
}
