import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth";

export interface DomainEvent {
  event: string;
  payload: Record<string, unknown>;
}

type Status = "connecting" | "open" | "closed";

function wsUrl(path: string): string {
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.host}${path}`;
}

/** Reconnecting WebSocket. Returns connection status; calls onEvent for each message. */
export function useSocket(path: string | null, onEvent: (e: DomainEvent) => void): Status {
  const [status, setStatus] = useState<Status>("connecting");
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });

  useEffect(() => {
    if (!path) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      setStatus("connecting");
      ws = new WebSocket(wsUrl(path));
      ws.onopen = () => {
        retry = 0;
        setStatus("open");
      };
      ws.onmessage = (m) => {
        try {
          handler.current(JSON.parse(m.data));
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = (e) => {
        setStatus("closed");
        if (stopped || e.code === 4401 || e.code === 4403) return;
        retry = Math.min(retry + 1, 6);
        timer = setTimeout(connect, 500 * 2 ** retry);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [path]);
  return status;
}

/** Staff socket: invalidates the given query keys whenever matching events arrive. */
export function useStaffLiveUpdates(
  keys: readonly (readonly unknown[])[],
  onEvent?: (e: DomainEvent) => void,
): Status {
  const qc = useQueryClient();
  const access = useAuthStore((s) => s.access);
  const slug = useAuthStore((s) => s.restaurantSlug);
  const path = access ? `/ws/staff/?token=${encodeURIComponent(access)}&restaurant=${slug ?? ""}` : null;
  return useSocket(path, (e) => {
    keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
    onEvent?.(e);
  });
}
