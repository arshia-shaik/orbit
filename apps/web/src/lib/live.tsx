"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { API_URL } from "./api";
import type { AuditEvent } from "./types";

interface LiveState {
  connected: boolean;
  events: AuditEvent[]; // newest first, capped
  unread: number;
  markRead: () => void;
}

const LiveContext = createContext<LiveState>({ connected: false, events: [], unread: 0, markRead: () => {} });
export const useLive = () => useContext(LiveContext);

const NOTIFY = new Set(["incident.detected", "investigation.completed", "remediation.validated", "simulation.completed",
  "simulation.failed", "workspace.bootstrapped"]);

/**
 * Subscribes to the backend's SSE audit stream. Each event invalidates cached queries so
 * every open view reflects backend state without a manual refresh (debounced to one
 * refetch wave per burst).
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [unread, setUnread] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const es = new EventSource(`${API_URL}/api/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener("audit", (msg) => {
      const ev = JSON.parse((msg as MessageEvent).data) as AuditEvent;
      setEvents((prev) => [ev, ...prev].slice(0, 60));
      if (NOTIFY.has(ev.action) || ev.action === "incident.status_changed") setUnread((n) => n + 1);
      if (ev.action === "incident.detected") {
        toast.error(ev.message, { description: `${ev.entity_id} · detected by ${ev.actor}`, id: ev.entity_id });
      } else if (ev.action === "incident.status_changed" && ev.payload?.to === "RESOLVED") {
        toast.success(`${ev.entity_id} resolved`, { description: ev.message });
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => qc.invalidateQueries(), 250);
    });
    return () => es.close();
  }, [qc]);

  return (
    <LiveContext.Provider value={{ connected, events, unread, markRead: () => setUnread(0) }}>
      {children}
    </LiveContext.Provider>
  );
}
