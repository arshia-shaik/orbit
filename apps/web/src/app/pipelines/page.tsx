"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Database, Workflow } from "lucide-react";
import Link from "next/link";

import { Badge, Card, ErrorState, PageHeader, Skeleton, Tip } from "@/components/ui/primitives";
import { RunStatusBadge, RunStrip } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, bizDate, compact, ms, num, pct } from "@/lib/format";
import type { Pipeline } from "@/lib/types";

export default function PipelinesPage() {
  const q = useQuery({ queryKey: ["pipelines"], queryFn: api.pipelines });
  const groups: [string, string, Pipeline[]][] = q.data ? [
    ["Ingestion", "Write-audit-publish: land → raw → contract checks → publish to clean (or hold)", q.data.filter((p) => p.kind === "INGESTION")],
    ["Transformation", "DuckDB SQL models rebuilt after every ingestion cycle", q.data.filter((p) => p.kind === "TRANSFORMATION")],
  ] : [];

  return (
    <>
      <PageHeader eyebrow="Pipeline Explorer" title="Pipelines"
        description="Run state follows PENDING → RUNNING → SUCCESS | FAILED. A failed quality gate is a failed run; retries after unexpected errors are recorded as separate runs." />
      {q.isError ? <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>
        : !q.data ? <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
        : (
          <div className="space-y-6">
            {groups.map(([title, desc, items]) => (
              <section key={title}>
                <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-[14px] font-semibold text-text">{title}</h2>
                  <span className="text-xs text-muted">{desc}</span>
                </div>
                <Card className="divide-y divide-border/70 md:hidden">
                  {items.map((p) => (
                    <Link key={p.id} href={`/pipelines/${p.id}`} className="block px-4 py-3.5 active:bg-surface-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-text-2">
                            {p.kind === "INGESTION" ? <Database className="h-3.5 w-3.5" /> : <Workflow className="h-3.5 w-3.5" />}
                          </span>
                          <span className="truncate font-mono text-[12.5px] text-text">{p.id}</span>
                        </span>
                        <RunStatusBadge status={p.status} />
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs text-muted">{p.source} <span className="text-faint">→</span> <span className="font-mono text-text-2">{p.destination}</span></p>
                      <div className="mt-2.5 flex items-end justify-between gap-3">
                        <div className="text-[11px] tabular text-faint">
                          {ago(p.last_run?.finished_at)} · {ms(p.last_run?.duration_ms)} · {num(p.last_run?.input_rows)} rows
                        </div>
                        <div className="text-right">
                          <RunStrip statuses={p.recent_statuses} />
                          <div className="mt-1 whitespace-nowrap text-[10.5px] text-faint">{pct(p.success_rate, 0)} success</div>
                        </div>
                      </div>
                    </Link>
                  ))}
                </Card>
                <Card className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[980px] text-[13px]">
                    <thead>
                      <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-faint">
                        <th className="px-5 py-2.5 font-medium">Pipeline</th>
                        <th className="px-3 py-2.5 font-medium">Source → destination</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                        <th className="px-3 py-2.5 font-medium">Last run</th>
                        <th className="px-3 py-2.5 font-medium">Duration</th>
                        <th className="px-3 py-2.5 font-medium">Records</th>
                        <th className="px-3 py-2.5 font-medium">Checks</th>
                        <th className="px-3 py-2.5 font-medium">Recent runs</th>
                        <th className="px-5 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((p) => (
                        <tr key={p.id} className="group border-b border-border/70 last:border-0 hover:bg-surface-2">
                          <td className="px-5 py-3">
                            <Link href={`/pipelines/${p.id}`} className="flex items-center gap-2.5">
                              <span className="grid h-7 w-7 place-items-center rounded-lg border border-border bg-surface-2 text-text-2">
                                {p.kind === "INGESTION" ? <Database className="h-3.5 w-3.5" /> : <Workflow className="h-3.5 w-3.5" />}
                              </span>
                              <span>
                                <span className="block font-mono text-[12.5px] text-text group-hover:text-accent">{p.id}</span>
                                <span className="block text-[11px] text-faint">{p.schedule}{p.contract_name && ` · contract ${p.contract_name}`}</span>
                              </span>
                            </Link>
                          </td>
                          <td className="max-w-[260px] px-3 py-3 text-xs text-muted">
                            <Tip content={p.description}><span className="line-clamp-2">{p.source} <span className="text-faint">→</span> <span className="font-mono text-text-2">{p.destination}</span></span></Tip>
                          </td>
                          <td className="px-3 py-3"><RunStatusBadge status={p.status} /></td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs text-muted">
                            <div>{ago(p.last_run?.finished_at)}</div>
                            <div className="text-faint">batch {bizDate(p.last_run?.business_date)}</div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs tabular text-text-2">{ms(p.last_run?.duration_ms)}<div className="text-faint">avg {ms(p.avg_duration_ms)}</div></td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs tabular text-text-2">{num(p.last_run?.input_rows)}<div className="text-faint">{compact(p.records_processed)} total</div></td>
                          <td className="px-3 py-3 text-xs">
                            {p.last_run && (
                              <span className="inline-flex gap-1 whitespace-nowrap">
                                <Badge tone="good">{p.last_run.checks_passed} ✓</Badge>
                                {p.last_run.checks_failed > 0 && <Badge tone="critical">{p.last_run.checks_failed} ✕</Badge>}
                                {p.last_run.checks_warned > 0 && <Badge tone="warning">{p.last_run.checks_warned} !</Badge>}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <RunStrip statuses={p.recent_statuses} />
                            <div className="mt-1 whitespace-nowrap text-[10.5px] text-faint">{pct(p.success_rate, 0)} success · {p.total_runs} run{p.total_runs === 1 ? "" : "s"}</div>
                          </td>
                          <td className="px-5 py-3 text-right">
                            <Link href={`/pipelines/${p.id}`} className="text-muted hover:text-accent" aria-label={`Open ${p.id}`}><ArrowRight className="h-4 w-4" /></Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              </section>
            ))}
          </div>
        )}
    </>
  );
}
