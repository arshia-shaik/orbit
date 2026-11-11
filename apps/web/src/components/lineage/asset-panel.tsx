"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpLeft, Route, X } from "lucide-react";
import Link from "next/link";

import { api } from "@/lib/api";
import { ago, bizDate, cn, ms, num, pct, titleCase } from "@/lib/format";

import { Badge, ErrorState, KeyValue, Mono, Skeleton } from "../ui/primitives";
import { HealthBadge, IncidentStatusBadge, RunStatusBadge, SeverityBadge } from "../ui/status";
import { TYPE_META } from "./asset-node";

export function AssetPanel({ assetId, onClose, onSelect }: { assetId: string; onClose: () => void; onSelect: (id: string) => void }) {
  const q = useQuery({ queryKey: ["asset", assetId], queryFn: () => api.asset(assetId) });
  const tr = useQuery({ queryKey: ["traverse", assetId], queryFn: () => api.traverse(assetId) });
  const d = q.data;
  const a = d?.asset;
  const t = a ? TYPE_META[a.asset_type] : null;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden border-l border-border bg-surface" aria-label="Asset details">
      <div className="flex items-start gap-3 border-b border-border px-5 py-4">
        {t && <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-text-2"><t.icon className="h-4.5 w-4.5" /></div>}
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm font-semibold text-text">{assetId}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {t && <Badge>{t.label}</Badge>}
            {a?.health && <HealthBadge status={a.health.status} />}
          </div>
        </div>
        <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-surface-3 hover:text-text" aria-label="Close panel"><X className="h-4 w-4" /></button>
      </div>

      {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : !d || !a ? (
        <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {a.health?.status === "POTENTIALLY_IMPACTED" && a.health.path && (
            <div className="mx-5 mt-4 rounded-lg border border-warning/30 bg-warning/[0.07] p-3 text-xs">
              <div className="mb-1.5 flex items-center gap-1.5 font-medium text-warning"><Route className="h-3.5 w-3.5" /> At risk via {a.health.distance}-hop dependency</div>
              <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-text-2">
                {a.health.path.map((p, i) => (
                  <span key={p} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-faint">→</span>}
                    <button className="hover:text-accent" onClick={() => onSelect(p)}>{p}</button>
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-muted">This is propagated risk, not confirmed corruption: downstream models are serving the last published data.</p>
            </div>
          )}
          {a.health?.status === "FAILED" && (
            <div className="mx-5 mt-4 rounded-lg border border-critical/30 bg-critical/[0.07] p-3 text-xs text-text-2">
              <span className="font-medium text-critical">Directly failed.</span> Open incident{a.health.incident_ids.length > 1 ? "s" : ""}:{" "}
              {a.health.incident_ids.map((i) => <Link key={i} href={`/incidents/${i}`} className="font-mono text-accent hover:underline">{i} </Link>)}
            </div>
          )}

          <div className="px-5 py-4">
            <p className="text-[13px] leading-relaxed text-text-2">{a.description}</p>
            <KeyValue className="mt-4" items={[
              ["Layer", titleCase(a.layer)],
              ["Owner", a.owner || "—"],
              ["Location", <Mono key="l">{a.location ?? "—"}</Mono>],
              ["Rows", num(a.row_count)],
              ["Materialized", ago(a.last_materialized_at)],
              ["Check pass rate", a.quality_pass_rate == null ? "—" : pct(a.quality_pass_rate)],
              ["Producer", a.produced_by_pipeline_id ? <Link key="p" className="font-mono text-xs text-accent hover:underline" href={`/pipelines/${a.produced_by_pipeline_id}`}>{a.produced_by_pipeline_id}</Link> : "—"],
            ]} />
          </div>

          <div className="grid grid-cols-2 gap-3 px-5 pb-4">
            <LineageList title="Upstream" icon={<ArrowUpLeft className="h-3.5 w-3.5" />} items={d.upstream} onSelect={onSelect} tone="text-accent-2" />
            <LineageList title="Downstream" icon={<ArrowDownRight className="h-3.5 w-3.5" />} items={d.downstream} onSelect={onSelect} tone="text-accent" />
          </div>
          {tr.data && <div className="px-5 pb-4 text-[11px] text-faint">Graph traversal computed server-side in {ms(tr.data.traversal_ms)}</div>}

          <Tabs.Root defaultValue={d.checks.length ? "checks" : "runs"} className="border-t border-border">
            <Tabs.List className="flex gap-1 border-b border-border px-4">
              {[["checks", `Checks (${d.checks.length})`], ["runs", "Runs"], ["incidents", `Incidents (${d.incidents.length})`], ...(d.schema ? [["schema", "Schema"]] : []), ...(d.preview ? [["preview", "Preview"]] : [])].map(([v, l]) => (
                <Tabs.Trigger key={v} value={v} className="-mb-px border-b-2 border-transparent px-2 py-2.5 text-xs font-medium text-muted data-[state=active]:border-accent data-[state=active]:text-text cursor-pointer">
                  {l}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <Tabs.Content value="checks" className="divide-y divide-border/70">
              {d.checks.length === 0 && <p className="px-5 py-6 text-center text-xs text-muted">No checks attached to this asset.</p>}
              {d.checks.map((c) => (
                <div key={c.id} className="px-5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className={cn("h-1.5 w-1.5 rounded-full", !c.latest ? "bg-neutral" : c.latest.passed ? "bg-good" : c.severity === "WARN" ? "bg-warning" : "bg-critical")} />
                    <span className="text-[12px] text-text">{titleCase(c.check_type)}{c.column_name && <span className="font-mono text-text-2"> · {c.column_name}</span>}</span>
                    <span className="ml-auto flex gap-[2px]">
                      {c.history.map((p, i) => <span key={i} className="h-3 w-[3px] rounded-sm" style={{ background: p ? "var(--good)" : "var(--critical)", opacity: p ? 0.6 : 1 }} />)}
                    </span>
                  </div>
                  <p className="mt-1 pl-3.5 text-[11px] text-muted">{c.latest?.message ?? c.description}</p>
                </div>
              ))}
            </Tabs.Content>
            <Tabs.Content value="runs" className="divide-y divide-border/70">
              {d.recent_runs.length === 0 && <p className="px-5 py-6 text-center text-xs text-muted">No runs produce this asset.</p>}
              {d.recent_runs.map((r) => (
                <Link key={r.id} href={`/runs/${r.id}`} className="flex items-center gap-3 px-5 py-2.5 text-xs hover:bg-surface-2">
                  <RunStatusBadge status={r.status} />
                  <span className="font-mono text-text-2">{bizDate(r.business_date)}</span>
                  <span className="text-muted">{num(r.input_rows)} in</span>
                  <span className="ml-auto tabular text-faint">{ms(r.duration_ms)}</span>
                </Link>
              ))}
            </Tabs.Content>
            <Tabs.Content value="incidents" className="divide-y divide-border/70">
              {d.incidents.length === 0 && <p className="px-5 py-6 text-center text-xs text-muted">No incidents on this asset.</p>}
              {d.incidents.map((i) => (
                <Link key={i.id} href={`/incidents/${i.id}`} className="block px-5 py-2.5 hover:bg-surface-2">
                  <div className="flex items-center gap-2"><span className="font-mono text-xs text-text">{i.id}</span><SeverityBadge severity={i.severity} /><IncidentStatusBadge status={i.status} className="ml-auto" /></div>
                  <p className="mt-1 truncate text-[11px] text-muted">{i.title}</p>
                </Link>
              ))}
            </Tabs.Content>
            {d.schema && (
              <Tabs.Content value="schema" className="px-5 py-3">
                <div className="mb-2 text-[11px] text-muted">Contract <span className="font-mono text-text-2">{d.schema.contract} v{d.schema.version}</span> · PK <span className="font-mono text-text-2">{d.schema.primary_key}</span> · {d.schema.cadence}</div>
                <table className="w-full text-xs">
                  <tbody>
                    {d.schema.columns.map((c) => (
                      <tr key={c.name} className="border-b border-border/60 last:border-0">
                        <td className="py-1.5 font-mono text-text">{c.name}</td>
                        <td className="py-1.5 font-mono text-accent-2">{c.type}</td>
                        <td className="py-1.5 text-right text-muted">{c.nullable ? (c.max_null_rate != null ? `null ≤ ${pct(c.max_null_rate, 0)}` : "nullable") : "required"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.schema.foreign_keys.length > 0 && (
                  <div className="mt-3 space-y-1 text-[11px] text-muted">
                    {d.schema.foreign_keys.map((f) => <div key={f.column}><span className="font-mono text-text-2">{f.column}</span> → <span className="font-mono text-text-2">{f.references}</span> ({f.severity})</div>)}
                  </div>
                )}
              </Tabs.Content>
            )}
            {d.preview && (
              <Tabs.Content value="preview" className="overflow-x-auto px-5 py-3">
                <div className="mb-2 text-[11px] text-muted">First rows of <span className="font-mono">{d.preview.source_file}</span> (PII masked)</div>
                <table className="w-max text-[11px]">
                  <thead><tr>{d.preview.columns.map((c) => <th key={c} className="border-b border-border px-2 py-1 text-left font-mono font-medium text-muted">{c}</th>)}</tr></thead>
                  <tbody>
                    {d.preview.rows.map((r, i) => (
                      <tr key={i}>{d.preview!.columns.map((c) => <td key={c} className="border-b border-border/50 px-2 py-1 font-mono text-text-2">{String(r[c] ?? "∅")}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </Tabs.Content>
            )}
          </Tabs.Root>
        </div>
      )}
    </aside>
  );
}

function LineageList({ title, icon, items, onSelect, tone }: {
  title: string; icon: React.ReactNode; items: { asset_id: string; distance: number }[]; onSelect: (id: string) => void; tone: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 p-3">
      <div className={cn("mb-2 flex items-center gap-1.5 text-[11px] font-medium", tone)}>{icon}{title} <span className="text-faint">{items.length}</span></div>
      <div className="max-h-28 space-y-1 overflow-y-auto">
        {items.length === 0 && <div className="text-[11px] text-faint">none</div>}
        {items.map((u) => (
          <button key={u.asset_id} onClick={() => onSelect(u.asset_id)} className="flex w-full items-center gap-1.5 text-left font-mono text-[11px] text-text-2 hover:text-text">
            <span className="w-4 text-faint">{u.distance}</span><span className="truncate">{u.asset_id}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
