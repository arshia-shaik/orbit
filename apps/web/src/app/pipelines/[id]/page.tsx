"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, FileCode2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { AXIS, ChartTooltip, GRID, topRadius } from "@/components/charts/chart-kit";
import { Badge, Button, Card, CardHeader, ErrorState, KeyValue, Mono, PageHeader, Skeleton } from "@/components/ui/primitives";
import { RunStatusBadge } from "@/components/ui/status";
import { api } from "@/lib/api";
import { bizDate, cn, dateTime, ms, num, pct, shortId } from "@/lib/format";

export default function PipelineDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const p = useQuery({ queryKey: ["pipeline", id], queryFn: () => api.pipeline(id) });
  const runs = useQuery({ queryKey: ["pipeline-runs", id, page], queryFn: () => api.pipelineRuns(id, page, 15), placeholderData: keepPreviousData });
  const chart = useQuery({ queryKey: ["pipeline-runs", id, "chart"], queryFn: () => api.pipelineRuns(id, 1, 40) });

  if (p.isError) return <Card><ErrorState error={p.error} retry={() => p.refetch()} /></Card>;
  const pl = p.data;
  const series = [...(chart.data?.items ?? [])].reverse().map((r) => ({ ...r, label: `${bizDate(r.business_date)}${r.attempt > 1 ? ` #${r.attempt}` : ""}` }));
  const pages = runs.data ? Math.max(1, Math.ceil(runs.data.total / 15)) : 1;

  return (
    <>
      <Link href="/pipelines" className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Pipelines</Link>
      <PageHeader eyebrow={pl?.kind === "INGESTION" ? "Ingestion pipeline" : "Transformation pipeline"}
        title={<span className="font-mono">{id}</span>} description={pl?.description}
        actions={pl && <RunStatusBadge status={pl.status} className="px-2.5 py-1.5 text-xs" />} />

      <div className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardHeader title="Configuration" />
          <div className="border-t border-border px-5 py-4">
            {!pl ? <Skeleton className="h-40" /> : (
              <KeyValue items={[
                ["Source", <span key="s" className="whitespace-normal text-xs text-text-2">{pl.source}</span>],
                ["Destination", <Mono key="d">{pl.destination}</Mono>],
                ["Schedule", pl.schedule],
                ["Contract", pl.contract_name ? <Mono key="c">pipelines/contracts/{pl.contract_name}.yaml</Mono> : "—"],
                ["SQL model", pl.sql_file ? <span key="q" className="inline-flex items-center gap-1"><FileCode2 className="h-3 w-3 text-faint" /><Mono>{pl.sql_file}</Mono></span> : "—"],
                ["Total runs", num(pl.total_runs)],
                ["Success rate", pct(pl.success_rate)],
                ["Avg duration", ms(pl.avg_duration_ms)],
                ["Rows processed", num(pl.records_processed)],
              ]} />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Execution duration" description="Wall-clock per run (last 40), coloured by outcome" />
          <div className="pb-3">
            {!chart.data ? <div className="px-5"><Skeleton className="h-[200px]" /></div> : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={series} margin={{ top: 4, right: 16, left: -6, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid {...GRID} />
                  <XAxis dataKey="label" {...AXIS} minTickGap={20} />
                  <YAxis tickFormatter={(v) => ms(v)} {...AXIS} width={56} />
                  <Tooltip cursor={{ fill: "var(--surface-3)", opacity: 0.5 }} content={<ChartTooltip rows={(r) => [
                    { label: "Duration", value: ms(r.duration_ms as number), color: r.status === "SUCCESS" ? "var(--good)" : "var(--critical)" },
                    { label: "Status", value: String(r.status) }, { label: "Input rows", value: num(r.input_rows as number) },
                  ]} labelFormatter={(l) => String(l)} />} />
                  <Bar dataKey="duration_ms" radius={topRadius} maxBarSize={18}
                    shape={(props: unknown) => {
                      const b = props as { x: number; y: number; width: number; height: number; payload: { status: string } };
                      return <rect x={b.x} y={b.y} width={b.width} height={Math.max(b.height, 1)} rx={3}
                        fill={b.payload.status === "SUCCESS" ? "var(--good)" : "var(--critical)"} fillOpacity={b.payload.status === "SUCCESS" ? 0.62 : 1} />;
                    }} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Run history" description="Click a run for logs, check results and associated incidents" />
        {runs.isError ? <ErrorState error={runs.error} /> : !runs.data ? <div className="p-5"><Skeleton className="h-60" /></div> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-[13px]">
                <thead>
                  <tr className="border-y border-border text-left text-[11px] uppercase tracking-wider text-faint">
                    {["Run", "Status", "Trigger", "Business date", "Started", "Duration", "Input", "Output", "Rejected", "Checks"].map((h) => <th key={h} className="px-4 py-2.5 font-medium first:pl-5">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {runs.data.items.map((r) => (
                    <tr key={r.id} onClick={() => router.push(`/runs/${r.id}`)} className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-surface-2">
                      <td className="px-4 py-2.5 pl-5 font-mono text-xs text-text">{shortId(r.id)}{r.attempt > 1 && <Badge tone="warning" className="ml-1.5">retry #{r.attempt}</Badge>}</td>
                      <td className="px-4 py-2.5"><RunStatusBadge status={r.status} /></td>
                      <td className="px-4 py-2.5 text-xs text-muted">{r.trigger.toLowerCase()}</td>
                      <td className="px-4 py-2.5 text-xs text-text-2">{bizDate(r.business_date)}</td>
                      <td className="px-4 py-2.5 text-xs text-muted">{dateTime(r.started_at)}</td>
                      <td className="px-4 py-2.5 text-xs tabular text-text-2">{ms(r.duration_ms)}</td>
                      <td className="px-4 py-2.5 text-xs tabular text-text-2">{num(r.input_rows)}</td>
                      <td className="px-4 py-2.5 text-xs tabular text-text-2">{num(r.output_rows)}</td>
                      <td className={cn("px-4 py-2.5 text-xs tabular", r.rejected_rows ? "text-critical" : "text-faint")}>{num(r.rejected_rows)}</td>
                      <td className="px-4 py-2.5 text-xs">
                        <span className="text-good">{r.checks_passed}✓</span>{r.checks_failed > 0 && <span className="ml-1.5 text-critical">{r.checks_failed}✕</span>}{r.checks_warned > 0 && <span className="ml-1.5 text-warning">{r.checks_warned}!</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-border px-5 py-2.5 text-xs text-muted">
              <span>{runs.data.total} runs · page {page} of {pages}</span>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((x) => x - 1)}><ChevronLeft className="h-3.5 w-3.5" />Prev</Button>
                <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage((x) => x + 1)}>Next<ChevronRight className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
