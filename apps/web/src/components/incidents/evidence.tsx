"use client";

import {
  Activity, FileWarning, GitBranch, History, ListTree, ScrollText, Table2, TrendingUp, Wrench, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { bizDate, cn, num, pct, time, titleCase } from "@/lib/format";
import type { Evidence } from "@/lib/types";

import { Badge, KeyValue, Mono } from "../ui/primitives";
import { RunStrip } from "../ui/status";

const KIND: Record<string, { icon: LucideIcon; label: string }> = {
  FAILED_CHECK: { icon: FileWarning, label: "Failed check" },
  SCHEMA_DIFF: { icon: ListTree, label: "Schema diff" },
  SAMPLE_RECORDS: { icon: Table2, label: "Sample records" },
  RUN_METADATA: { icon: Activity, label: "Run metadata" },
  LINEAGE_IMPACT: { icon: GitBranch, label: "Lineage impact" },
  RUN_LOGS: { icon: ScrollText, label: "Run logs" },
  RUN_HISTORY: { icon: History, label: "Run history" },
  CHECK_TREND: { icon: TrendingUp, label: "Check trend" },
  REMEDIATION_FEASIBILITY: { icon: Wrench, label: "Feasibility" },
};

export function EvidenceCard({ ev, highlighted }: { ev: Evidence; highlighted?: boolean }) {
  const k = KIND[ev.kind] ?? { icon: FileWarning, label: titleCase(ev.kind) };
  return (
    <div id={`evidence-${ev.label}`}
      className={cn("scroll-mt-24 rounded-xl border bg-surface transition-shadow duration-300",
        highlighted ? "border-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_18%,transparent)]" : "border-border")}>
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
        <span className="rounded-md bg-accent-2/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent-2">{ev.label}</span>
        <k.icon className="h-3.5 w-3.5 text-faint" />
        <span className="text-[11px] font-medium uppercase tracking-wider text-faint">{k.label}</span>
        <span className="min-w-0 truncate text-[12.5px] text-text">{ev.title}</span>
        <span className="ml-auto whitespace-nowrap text-[10.5px] text-faint">{ev.collected_by} · {time(ev.collected_at)}</span>
      </div>
      <div className="px-4 py-3">{renderBody(ev)}</div>
    </div>
  );
}

function renderBody(ev: Evidence): ReactNode {
  const p = ev.payload;
  switch (ev.kind) {
    case "FAILED_CHECK": return <FailedCheck p={p} />;
    case "SCHEMA_DIFF": return <SchemaDiff p={p} />;
    case "SAMPLE_RECORDS": return <RecordsTable rows={p.records ?? []} note={p.note} />;
    case "RUN_METADATA":
      return <KeyValue items={[
        ["Run", <Link key="r" href={`/runs/${p.run_id}`} className="font-mono text-xs text-accent hover:underline">{p.run_id}</Link>],
        ["Pipeline", <Mono key="p">{p.pipeline_id}</Mono>], ["Batch", <Mono key="b">{p.batch_id ?? "none (no batch landed)"}</Mono>],
        ["Business date", bizDate(p.business_date)], ["Input rows", num(p.input_rows)], ["Trigger · attempt", `${p.trigger} · #${p.attempt}`],
      ]} />;
    case "LINEAGE_IMPACT":
      return (
        <div className="space-y-1.5">
          {(p.downstream ?? []).map((d: { asset_id: string; asset_type: string; distance: number; path: string[] }) => (
            <div key={d.asset_id} className="flex items-center gap-2 text-xs">
              <span className="w-10 text-[10.5px] tabular text-faint">{d.distance} hop{d.distance > 1 ? "s" : ""}</span>
              <Link href={`/lineage?asset=${d.asset_id}`} className="font-mono text-text-2 hover:text-accent">{d.asset_id}</Link>
              <Badge className="ml-auto">{titleCase(d.asset_type)}</Badge>
            </div>
          ))}
        </div>
      );
    case "RUN_LOGS":
      return (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-border bg-bg/60 p-2 font-mono text-[11px] leading-relaxed">
          {(p.lines ?? []).map((l: { ts: string; level: string; event: string; message: string }, i: number) => (
            <div key={i} className="flex gap-2">
              <span className="text-faint">{time(l.ts)}</span>
              <span className={cn("w-11 shrink-0", l.level === "ERROR" ? "text-critical" : l.level === "WARN" ? "text-warning" : "text-muted")}>{l.level}</span>
              <span className="text-accent-2">{l.event}</span>
              <span className="text-text-2">{l.message}</span>
            </div>
          ))}
        </div>
      );
    case "RUN_HISTORY":
      return (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <RunStrip statuses={[...(p.runs ?? [])].reverse().map((r: { status: string }) => r.status)} />
          <span className="text-muted">Typical input <span className="font-medium text-text tabular">{num(p.typical_input_rows)}</span> rows</span>
          <span className="text-muted"><span className="font-medium text-text tabular">{p.consecutive_successes_before_incident}</span> consecutive successes before this run</span>
        </div>
      );
    case "CHECK_TREND":
      return (
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-end gap-[3px]">
            {[...(p.results ?? [])].reverse().map((r: { passed: boolean; observed_value: number | null }, i: number) => (
              <span key={i} title={`observed ${r.observed_value}`} className="w-2 rounded-sm" style={{ height: 18, background: r.passed ? "var(--good)" : "var(--critical)", opacity: r.passed ? 0.6 : 1 }} />
            ))}
          </div>
          <span className="text-muted">Passed <span className="font-medium text-text">{p.previous_pass_count}</span> of last {(p.results ?? []).length} executions</span>
        </div>
      );
    default:
      return <KeyValue items={Object.entries(p).filter(([, v]) => typeof v !== "object" || v === null)
        .map(([k, v]) => [titleCase(k), <span key={k} className="text-text-2">{String(v ?? "-")}</span>])} />;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function FailedCheck({ p }: { p: Record<string, any> }) {
  const rate = p.observed_null_rate ?? (p.total_rows ? p.failed_rows / p.total_rows : null);
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-text">{p.message}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Check" value={<Mono className="text-[11px]">{p.check_id}</Mono>} />
        {p.expected_null_rate !== undefined ? (
          <>
            <Metric label="Expected null rate" value={pct(p.expected_null_rate, 0)} />
            <Metric label="Observed null rate" value={pct(p.observed_null_rate, 2)} tone="critical" />
          </>
        ) : p.missing_business_dates ? (
          <>
            <Metric label="Missing date" value={(p.missing_business_dates as string[]).map(bizDate).join(", ")} tone="critical" />
            <Metric label="Last arrival" value={bizDate(p.latest_business_date)} />
          </>
        ) : p.check_type === "VOLUME" ? (
          <>
            <Metric label="New distinct keys" value={num(p.observed_keys)} tone="critical" />
            <Metric label={`Median of ${(p.history ?? []).length}`} value={num(Math.round(p.median))} />
            <Metric label="Change · robust z" value={`${p.relative_change > 0 ? "+" : ""}${Math.round(p.relative_change * 100)}% · ${p.robust_z > 0 ? "+" : ""}${Number(p.robust_z).toFixed(1)}`} tone="critical" />
          </>
        ) : p.check_type === "SCHEMA" ? (
          <Metric label="Contract violations" value={num(p.observed_value)} tone="critical" />
        ) : (
          <>
            <Metric label="Failing rows" value={num(p.failed_rows)} tone="critical" />
            <Metric label="Of batch" value={rate != null ? pct(rate, 2) : "-"} />
          </>
        )}
        {p.check_type !== "VOLUME" && <Metric label="Rows in batch" value={num(p.total_rows || null)} />}
      </div>
      {p.check_type === "VOLUME" && p.history?.length > 0 && <VolumeChart p={p} />}
      {p.duplicate_keys_within_batch !== undefined && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Dup keys in batch" value={num(p.duplicate_keys_within_batch)} />
          <Metric label="Conflicting payloads" value={num(p.conflicting_keys_within_batch)} tone={p.conflicting_keys_within_batch ? "warning" : undefined} />
          <Metric label="Keys already published" value={num(p.keys_already_published)} />
          <Metric label="Exact replays" value={num(p.exact_replays_of_published_rows)} />
        </div>
      )}
      {p.last_successful_ingestion && (
        <div className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-muted">
          Last successful ingestion: <Mono>{p.last_successful_ingestion.batch_id}</Mono> · processed {time(p.last_successful_ingestion.processed_at)}
        </div>
      )}
      {(p.sample_keys?.length > 0 || p.orphan_values?.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">{p.orphan_values ? "Orphan values" : "Affected keys"}:</span>
          {(p.orphan_values ?? p.sample_keys).slice(0, 12).map((k: string | number) => (
            <span key={String(k)} className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-text-2">{String(k)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** History bars (oldest → newest), the expected band, and the held batch: all from the check's own payload. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function VolumeChart({ p }: { p: Record<string, any> }) {
  const hist = [...(p.history as { business_date: string; keys: number }[])].reverse();
  const values = [...hist.map((h) => h.keys), p.observed_keys, p.expected_high];
  const max = Math.max(...values) * 1.08 || 1;
  const W = 100 / (hist.length + 1);
  const y = (v: number) => 100 - (v / max) * 100;
  return (
    <figure className="rounded-lg border border-border bg-surface-2/60 p-3">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-28 w-full" role="img"
        aria-label={`Distinct keys per published batch; this batch ${p.observed_keys} against an expected ${p.expected_low} to ${p.expected_high}`}>
        <rect x="0" width="100" y={y(p.expected_high)} height={Math.max(0.5, y(p.expected_low) - y(p.expected_high))}
          fill="var(--good)" opacity="0.10" />
        <line x1="0" x2="100" y1={y(p.median)} y2={y(p.median)} stroke="var(--good)" strokeWidth="0.6" strokeDasharray="1.5 1.5" vectorEffect="non-scaling-stroke" />
        {hist.map((h, i) => (
          <rect key={h.business_date} x={i * W + W * 0.18} width={W * 0.64} y={y(h.keys)} height={100 - y(h.keys)} rx="0.6"
            fill="var(--muted)" opacity="0.55"><title>{`${bizDate(h.business_date)}: ${num(h.keys)} keys`}</title></rect>
        ))}
        <rect x={hist.length * W + W * 0.18} width={W * 0.64} y={y(p.observed_keys)} height={100 - y(p.observed_keys)} rx="0.6"
          fill="var(--critical)"><title>{`This batch: ${num(p.observed_keys)} keys`}</title></rect>
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-good/25" />expected {num(p.expected_low)}–{num(p.expected_high)}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-px w-3 border-t border-dashed border-good" />median {num(Math.round(p.median))}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-muted/60" />published history</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-critical" />this batch (held)</span>
        <span className="ml-auto text-faint">anomalous only if |z| &gt; {p.z_threshold} and change ≥ {Math.round(p.min_relative_change * 100)}%</span>
      </figcaption>
    </figure>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function SchemaDiff({ p }: { p: Record<string, any> }) {
  const observed = new Map<string, string>((p.observed ?? []).map((c: { name: string; type: string }) => [c.name, c.type]));
  const names: string[] = [...(p.expected ?? []).map((c: { name: string }) => c.name), ...(p.unexpected_columns ?? [])];
  const expected = new Map<string, string>((p.expected ?? []).map((c: { name: string; type: string }) => [c.name, c.type]));
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-xs">
        <thead className="bg-surface-2 text-[10.5px] uppercase tracking-wider text-faint">
          <tr><th className="px-3 py-2 text-left font-medium">Column</th><th className="px-3 py-2 text-left font-medium">Contract v{p.contract_version}</th><th className="px-3 py-2 text-left font-medium">Observed batch</th><th className="px-3 py-2 text-right font-medium">Status</th></tr>
        </thead>
        <tbody>
          {names.map((n) => {
            const e = expected.get(n), o = observed.get(n);
            const status = !e ? "unexpected" : !o ? "missing" : e !== o ? "changed" : "ok";
            return (
              <tr key={n} className={cn("border-t border-border/70", status !== "ok" && "bg-critical/[0.06]")}>
                <td className="px-3 py-1.5 font-mono text-text">{n}</td>
                <td className="px-3 py-1.5 font-mono text-text-2">{e ?? "-"}</td>
                <td className={cn("px-3 py-1.5 font-mono", status === "ok" ? "text-text-2" : "font-semibold text-critical")}>{o ?? "-"}</td>
                <td className="px-3 py-1.5 text-right">
                  {status === "ok" ? <span className="text-faint">match</span> : <Badge tone="critical">{status}</Badge>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RecordsTable({ rows, note }: { rows: Record<string, unknown>[]; note?: string }) {
  if (!rows.length) return <p className="text-xs text-muted">No records.</p>;
  const cols = Object.keys(rows[0]);
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-max min-w-full text-[11px]">
          <thead className="bg-surface-2"><tr>{cols.map((c) => <th key={c} className="px-2.5 py-1.5 text-left font-mono font-medium text-muted">{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border/60">
                {cols.map((c) => <td key={c} className={cn("px-2.5 py-1.5 font-mono", r[c] == null ? "text-critical" : "text-text-2")}>{r[c] == null ? "NULL" : String(r[c])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="mt-1.5 text-[10.5px] text-faint">{note}</p>}
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: ReactNode; tone?: "critical" | "warning" }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 px-3 py-2">
      <div className="text-[10.5px] text-faint">{label}</div>
      <div className={cn("mt-0.5 truncate text-[13px] font-semibold tabular", tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-text")}>{value}</div>
    </div>
  );
}
