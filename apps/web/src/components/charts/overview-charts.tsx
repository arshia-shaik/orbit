"use client";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

import { bizDate, compact, ms, num, pct } from "@/lib/format";
import type { Overview, TimelinePoint } from "@/lib/types";

import { HEALTH, SEVERITY, toneVar } from "../ui/status";
import { AXIS, ChartTooltip, GRID, Legend, endRadius, topRadius } from "./chart-kit";

const H = 220;

/** Stacked success/failed runs per business date. Status colours; legend + tooltip carry identity. */
export function RunHealthChart({ data }: { data: TimelinePoint[] }) {
  return (
    <div>
      <Legend className="px-5 pb-2" items={[
        { label: "Succeeded", color: "color-mix(in oklab, var(--good) 55%, var(--surface))", value: num(data.reduce((a, d) => a + d.runs_success, 0)) },
        { label: "Failed", color: "var(--critical)", value: num(data.reduce((a, d) => a + d.runs_failed, 0)) },
      ]} />
      <ResponsiveContainer width="100%" height={H}>
        <BarChart data={data} margin={{ top: 4, right: 16, left: -12, bottom: 0 }} barCategoryGap="34%" maxBarSize={26}>
          <defs>
            <linearGradient id="bar-ok" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--good)" stopOpacity={0.75} />
              <stop offset="1" stopColor="var(--good)" stopOpacity={0.22} />
            </linearGradient>
            <linearGradient id="bar-bad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--critical)" stopOpacity={1} />
              <stop offset="1" stopColor="var(--critical)" stopOpacity={0.7} />
            </linearGradient>
          </defs>
          <CartesianGrid {...GRID} />
          <XAxis dataKey="business_date" tickFormatter={bizDate} {...AXIS} minTickGap={16} />
          <YAxis allowDecimals={false} {...AXIS} width={44} />
          <Tooltip cursor={{ fill: "var(--surface-3)", opacity: 0.5 }}
            content={<ChartTooltip labelFormatter={(l) => bizDate(String(l))} valueFormatter={(v) => `${v} runs`} />} />
          <Bar dataKey="runs_success" name="Succeeded" stackId="r" fill="url(#bar-ok)" stroke="var(--surface)" strokeWidth={2} radius={[0, 0, 0, 0]} />
          <Bar dataKey="runs_failed" name="Failed" stackId="r" fill="url(#bar-bad)" radius={topRadius} style={{ filter: "drop-shadow(0 0 6px color-mix(in oklab, var(--critical) 60%, transparent))" }} stroke="var(--surface)" strokeWidth={2} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Single-series pass-rate line (title names the series, so no legend box). */
export function QualityTrendChart({ data }: { data: TimelinePoint[] }) {
  const values = data.map((d) => d.quality_pass_rate).filter((x): x is number => x != null);
  const lo = values.length ? Math.max(0, Math.floor((Math.min(...values) - 0.01) * 100) / 100) : 0.9;
  return (
    <ResponsiveContainer width="100%" height={H}>
      <AreaChart data={data} margin={{ top: 8, right: 16, left: -6, bottom: 0 }}>
        <defs>
          <linearGradient id="q-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--series-1)" stopOpacity={0.3} />
            <stop offset="1" stopColor="var(--series-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="business_date" tickFormatter={bizDate} {...AXIS} minTickGap={16} />
        <YAxis domain={[lo, 1]} tickFormatter={(v) => `${Math.round(v * 1000) / 10}%`} {...AXIS} width={50} />
        <Tooltip cursor={{ stroke: "var(--axis)" }} content={<ChartTooltip labelFormatter={(l) => bizDate(String(l))}
          rows={(p) => [
            { label: "Pass rate", value: pct(p.quality_pass_rate as number, 2), color: "var(--series-1)" },
            { label: "Checks executed", value: num(p.checks_executed as number) },
          ]} />} />
        <Area type="monotone" dataKey="quality_pass_rate" name="Pass rate" stroke="var(--series-1)" strokeWidth={2} fill="url(#q-fill)"
          style={{ filter: "drop-shadow(0 0 6px color-mix(in oklab, var(--series-1) 55%, transparent))" }}
          dot={{ r: 3, strokeWidth: 2, stroke: "var(--surface)", fill: "var(--series-1)" }} activeDot={{ r: 5, stroke: "var(--surface)", strokeWidth: 2 }}
          connectNulls />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function RecordsChart({ data }: { data: TimelinePoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={H}>
      <AreaChart data={data} margin={{ top: 8, right: 16, left: -6, bottom: 0 }}>
        <defs>
          <linearGradient id="rec-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--series-2)" stopOpacity={0.28} />
            <stop offset="1" stopColor="var(--series-2)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="business_date" tickFormatter={bizDate} {...AXIS} minTickGap={16} />
        <YAxis tickFormatter={compact} {...AXIS} width={50} />
        <Tooltip cursor={{ stroke: "var(--axis)" }} content={<ChartTooltip labelFormatter={(l) => bizDate(String(l))}
          rows={(p) => [
            { label: "Records ingested", value: num(p.records_ingested as number), color: "var(--series-2)" },
            { label: "Avg run duration", value: ms(p.avg_run_ms as number) },
          ]} />} />
        <Area type="monotone" dataKey="records_ingested" stroke="var(--series-2)" strokeWidth={2} fill="url(#rec-fill)"
          style={{ filter: "drop-shadow(0 0 6px color-mix(in oklab, var(--series-2) 55%, transparent))" }}
          activeDot={{ r: 5, stroke: "var(--surface)", strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Horizontal bars, each direct-labelled with icon + label + count (status colours never alone). */
export function SeverityBars({ data }: { data: Overview["incidents_by_severity"] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="space-y-3 px-5 pb-5 pt-1">
      {data.map((d) => {
        const m = SEVERITY[d.severity];
        return (
          <div key={d.severity} className="grid grid-cols-[92px_1fr_36px] items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-text-2">
              <m.icon className="h-3.5 w-3.5" style={{ color: toneVar[m.tone] }} /> {m.label}
            </span>
            <div className="h-2 rounded-full bg-surface-3">
              <div className="h-2 rounded-full transition-[width] duration-500" style={{ width: `${(d.count / max) * 100}%`, background: toneVar[m.tone], minWidth: d.count ? 6 : 0 }} />
            </div>
            <span className="text-right text-xs font-medium tabular text-text">{d.count}</span>
          </div>
        );
      })}
    </div>
  );
}

export function DurationChart({ data }: { data: Overview["pipeline_durations"] }) {
  const rows = [...data].sort((a, b) => b.avg_ms - a.avg_ms);
  return (
    <div>
      <Legend className="px-5 pb-2" items={[
        { label: "Ingestion", color: "var(--series-1)" }, { label: "Transformation", color: "var(--series-3)" },
      ]} />
      <ResponsiveContainer width="100%" height={Math.max(H, rows.length * 26 + 20)}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 24, left: 8, bottom: 0 }} barCategoryGap={6}>
          <CartesianGrid {...GRID} vertical horizontal={false} />
          <XAxis type="number" tickFormatter={(v) => ms(v)} {...AXIS} />
          <YAxis type="category" dataKey="pipeline_id" width={164} {...AXIS} tick={{ fill: "var(--text-2)", fontSize: 11 }} />
          <Tooltip cursor={{ fill: "var(--surface-3)", opacity: 0.5 }} content={<ChartTooltip
            rows={(p) => [
              { label: "Average", value: ms(p.avg_ms as number), color: p.kind === "INGESTION" ? "var(--series-1)" : "var(--series-3)" },
              { label: "p95", value: ms(p.p95_ms as number) },
              { label: "Runs", value: num(p.runs as number) },
            ]} />} />
          <Bar dataKey="avg_ms" radius={endRadius} barSize={10}
            shape={(props: unknown) => {
              const p = props as { x: number; y: number; width: number; height: number; payload: { kind: string } };
              return <rect x={p.x} y={p.y} width={Math.max(p.width, 2)} height={p.height} rx={3}
                fill={p.payload.kind === "INGESTION" ? "var(--series-1)" : "var(--series-3)"} />;
            }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Segmented meter of asset health with a legend that carries labels + counts. */
export function AssetHealthMeter({ data }: { data: Overview["asset_health"] }) {
  const total = data.reduce((a, d) => a + d.count, 0) || 1;
  return (
    <div className="px-5 pb-5">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full">
        {data.filter((d) => d.count > 0).map((d) => (
          <div key={d.status} className="h-full transition-[flex-grow] duration-500 first:rounded-l-full last:rounded-r-full"
            style={{ flexGrow: d.count, background: toneVar[HEALTH[d.status].tone] }} title={`${HEALTH[d.status].label}: ${d.count}`} />
        ))}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-y-2.5">
        {data.map((d) => {
          const m = HEALTH[d.status];
          return (
            <div key={d.status} className="flex items-center gap-2">
              <m.icon className="h-3.5 w-3.5" style={{ color: toneVar[m.tone] }} />
              <span className="text-xs text-muted">{m.label}</span>
              <span className="ml-auto text-xs font-medium tabular text-text">{d.count}</span>
              <span className="w-9 text-right text-[11px] tabular text-faint">{Math.round((d.count / total) * 100)}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Sparkline({ values, color = "var(--series-1)" }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const data = values.map((v, i) => ({ i, v }));
  return (
    <ResponsiveContainer width="100%" height={32}>
      <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.5} fill={color} fillOpacity={0.08} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
