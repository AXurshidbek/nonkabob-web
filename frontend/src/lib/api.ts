import { useAuthStore } from "@/stores/auth";
import i18n from "@/i18n";

export const API_BASE = "/api/v1";

export interface ApiErrorBody {
  code: string;
  message: string;
  details: Record<string, unknown> | unknown[];
}

export class ApiError extends Error {
  status: number;
  code: string;
  details: ApiErrorBody["details"];

  constructor(status: number, body: ApiErrorBody) {
    super(body.message || `Request failed (${status})`);
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }

  /** First field-level validation message, if any. */
  fieldMessage(): string | null {
    const walk = (v: unknown): string | null => {
      if (typeof v === "string") return v;
      if (Array.isArray(v)) {
        for (const x of v) {
          const r = walk(x);
          if (r) return r;
        }
      } else if (v && typeof v === "object") {
        for (const x of Object.values(v)) {
          const r = walk(x);
          if (r) return r;
        }
      }
      return null;
    };
    return walk(this.details);
  }
}

export interface Page<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

type Query = Record<string, string | number | boolean | null | undefined | string[]>;

export function qs(params?: Query): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Query;
  headers?: Record<string, string>;
  auth?: boolean;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

let refreshing: Promise<boolean> | null = null;

async function refreshAccess(): Promise<boolean> {
  const { refresh, setTokens, clear } = useAuthStore.getState();
  if (!refresh) return false;
  refreshing ??= fetch(`${API_BASE}/auth/refresh/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh }),
  })
    .then(async (r) => {
      if (!r.ok) {
        clear();
        return false;
      }
      const data = await r.json();
      setTokens(data.access, data.refresh ?? refresh);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function request<T>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const { access, restaurantSlug } = useAuthStore.getState();
  const headers: Record<string, string> = { Accept: "application/json", "Accept-Language": i18n.language };
  const isForm = opts.body instanceof FormData;
  if (opts.body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  if (opts.auth !== false && access) headers.Authorization = `Bearer ${access}`;
  if (opts.auth !== false && restaurantSlug) headers["X-Restaurant"] = restaurantSlug;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  Object.assign(headers, opts.headers);

  const res = await fetch(`${API_BASE}${path}${qs(opts.query)}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    signal: opts.signal,
  });

  if (res.status === 401 && opts.auth !== false && !retried && (await refreshAccess())) {
    return request<T>(path, opts, true);
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get("content-type") ?? "";
  const data = ct.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const body: ApiErrorBody =
      data && typeof data === "object" && "error" in data
        ? (data as { error: ApiErrorBody }).error
        : { code: "http_error", message: res.statusText, details: {} };
    throw new ApiError(res.status, body);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query, opts: RequestOptions = {}) => request<T>(path, { ...opts, query }),
  post: <T>(path: string, body?: unknown, opts: RequestOptions = {}) =>
    request<T>(path, { ...opts, method: "POST", body: body ?? {} }),
  put: <T>(path: string, body: unknown, opts: RequestOptions = {}) => request<T>(path, { ...opts, method: "PUT", body }),
  patch: <T>(path: string, body: unknown, opts: RequestOptions = {}) =>
    request<T>(path, { ...opts, method: "PATCH", body }),
  delete: <T = void>(path: string, opts: RequestOptions = {}) => request<T>(path, { ...opts, method: "DELETE" }),
};

/** Authenticated binary download (e.g. QR PNG) as an object URL. */
export async function fetchBlobUrl(path: string): Promise<string> {
  const { access, restaurantSlug } = useAuthStore.getState();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${access}`, ...(restaurantSlug ? { "X-Restaurant": restaurantSlug } : {}) },
  });
  if (!res.ok) throw new ApiError(res.status, { code: "http_error", message: res.statusText, details: {} });
  return URL.createObjectURL(await res.blob());
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "validation_error") return err.fieldMessage() ?? err.message;
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
