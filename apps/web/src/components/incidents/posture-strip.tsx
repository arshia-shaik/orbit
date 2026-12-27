"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertOctagon, CheckCircle2, Clock, Radar, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";

import { api } from "@/lib/api";
import { ms } from "@/lib/format";
import type { Incident } from "@/lib/types";

import { Card, Skeleton } from "../ui/primitives";
import { toneVar, type Tone } from "../ui/status";

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Incident posture computed client-side from the persisted incident records — no separate metrics. */
export function posture(items: Incident[]) {
  const open = items.filter((i) => i.status !== "RESOLVED");
  const resolved = items.filter((i) => i.status === "RESOLVED" && i.resolved_at);
  return {
    open: open.length,
    urgent: open.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length,
    resolved: resolved.length,
    mttr: median(resolved.map((i) => new Date(i.resolved_at!).getTime() - new Date(i.detected_at).getTime())),
    detection: median(items.flatMap((i) => (i.detection_latency_ms == null ? [] : [i.detection_latency_ms]))),
  };
}

function Stat({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub: ReactNode; tone?: Tone }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">
        <span style={tone ? { color: toneVar[tone] } : undefined}>{icon}</span>{label}
      </div>
      <div className="mt-1.5 font-display text-[28px] font-semibold leading-none tabular text-text"
        style={tone ? { color: toneVar[tone] } : undefined}>{value}</div>
      <div className="mt-1.5 truncate text-[11px] text-muted">{sub}</div>
    </div>
  );
}

export function PostureStrip() {
  const q = useQuery({ queryKey: ["incidents", "posture"], queryFn: () => api.incidents({ page_size: 200 }) });
  if (q.isError) return null;
  if (!q.data) return <Skeleton className="mb-5 h-[104px] rounded-2xl" />;
  const p = posture(q.data.items);
  const sample = q.data.total > q.data.items.length ? `latest ${q.data.items.length} of ${q.data.total}` : `${q.data.total} total`;
  return (
    <Card className="mb-5 grid grid-cols-2 lg:grid-cols-5 [&>*]:border-border max-lg:[&>*:not(:last-child)]:border-b max-lg:[&>*:nth-child(even)]:border-l max-lg:[&>*:last-child]:col-span-2 lg:[&>*+*]:border-l">
      <Stat icon={<ShieldAlert className="h-3.5 w-3.5" />} label="Open" value={p.open}
        tone={p.open ? "critical" : "good"} sub={p.open ? "awaiting resolution" : "all clear"} />
      <Stat icon={<AlertOctagon className="h-3.5 w-3.5" />} label="Critical + high" value={p.urgent}
        tone={p.urgent ? "serious" : undefined} sub="open, high blast radius" />
      <Stat icon={<CheckCircle2 className="h-3.5 w-3.5" />} label="Resolved" value={p.resolved}
        tone={p.resolved ? "good" : undefined} sub={sample} />
      <Stat icon={<Clock className="h-3.5 w-3.5" />} label="Time to resolve" value={ms(p.mttr)}
        sub="median · detected → verified fix" />
      <Stat icon={<Radar className="h-3.5 w-3.5" />} label="Detection" value={ms(p.detection)}
        sub="median · batch landed → incident" />
    </Card>
  );
}
