"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/format";

/** Shared chart chrome. Values/labels use text tokens; colour is carried by the swatch only. */
export const AXIS = { stroke: "var(--axis)", tick: { fill: "var(--muted)", fontSize: 11 }, tickLine: false, axisLine: false } as const;
export const GRID = { stroke: "var(--grid)", strokeDasharray: "0", vertical: false } as const;

export function ChartTooltip({ active, payload, label, labelFormatter, valueFormatter, rows }: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string; dataKey?: string; payload?: Record<string, unknown> }[];
  label?: string | number;
  labelFormatter?: (l: string | number | undefined) => ReactNode;
  valueFormatter?: (v: number, key?: string) => ReactNode;
  rows?: (p: Record<string, unknown>) => { label: string; value: ReactNode; color?: string }[];
}) {
  if (!active || !payload?.length) return null;
  const items = rows
    ? rows(payload[0].payload ?? {})
    : payload.map((p) => ({ label: String(p.name), value: valueFormatter ? valueFormatter(Number(p.value), p.dataKey) : p.value, color: p.color }));
  return (
    <div className="min-w-[160px] rounded-lg border border-border-strong bg-surface-3/95 px-3 py-2 text-xs shadow-card backdrop-blur">
      {label !== undefined && <div className="mb-1.5 font-medium text-text">{labelFormatter ? labelFormatter(label) : label}</div>}
      <div className="space-y-1">
        {items.map((it) => (
          <div key={it.label} className="flex items-center gap-2">
            {it.color && <span className="h-2 w-2 rounded-[3px]" style={{ background: it.color }} />}
            <span className="text-muted">{it.label}</span>
            <span className="ml-auto pl-3 font-medium tabular text-text">{it.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Legend({ items, className }: { items: { label: string; color: string; value?: ReactNode }[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted", className)}>
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[3px]" style={{ background: i.color }} />
          {i.label}
          {i.value !== undefined && <span className="font-medium text-text-2 tabular">{i.value}</span>}
        </span>
      ))}
    </div>
  );
}

/** Rounded data-end bar shape (4px radius on the value end only, baseline stays square). */
export const topRadius: [number, number, number, number] = [4, 4, 0, 0];
export const endRadius: [number, number, number, number] = [0, 4, 4, 0];
