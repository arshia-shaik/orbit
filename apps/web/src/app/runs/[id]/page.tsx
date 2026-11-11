"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, CircleAlert, ShieldAlert, XCircle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";

import { Badge, Card, CardHeader, ErrorState, Mono, PageHeader, Skeleton } from "@/components/ui/primitives";
import { RunStatusBadge } from "@/components/ui/status";
import { api } from "@/lib/api";
import { bizDate, cn, dateTime, ms, num, shortId, time, titleCase } from "@/lib/format";

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["run", id], queryFn: () => api.run(id) });
  if (q.isError) return <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>;
  if (!q.data) return <Skeleton className="h-[600px] rounded-xl" />;
  const { run: r, logs, quality_results: qr, incident_ids, retries } = q.data;

  return (
    <>
      <Link href={`/pipelines/${r.pipeline_id}`} className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> {r.pipeline_id}</Link>
      <PageHeader eyebrow="Pipeline run" title={<span className="font-mono">{r.id}</span>}
        description={<>Execution of <Mono>{r.pipeline_id}</Mono> for business date {bizDate(r.business_date)} · trigger {r.trigger.toLowerCase()} · attempt #{r.attempt}</>}
        actions={<RunStatusBadge status={r.status} className="px-2.5 py-1.5 text-xs" />} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Started" value={time(r.started_at)} sub={dateTime(r.started_at)} />
        <Stat label="Completed" value={time(r.finished_at)} sub={dateTime(r.finished_at)} />
        <Stat label="Duration" value={ms(r.duration_ms)} />
        <Stat label="Input rows" value={num(r.input_rows)} />
        <Stat label="Output rows" value={num(r.output_rows)} sub={r.status === "FAILED" && r.input_rows ? "batch held — not published" : undefined} />
        <Stat label="Rows failing checks" value={num(r.rejected_rows)} tone={r.rejected_rows ? "critical" : undefined} />
        <Stat label="Checks" value={<span><span className="text-good">{r.checks_passed}</span><span className="text-faint"> / </span><span className={r.checks_failed ? "text-critical" : "text-faint"}>{r.checks_failed}</span><span className="text-faint"> / </span><span className={r.checks_warned ? "text-warning" : "text-faint"}>{r.checks_warned}</span></span>} sub="pass / fail / warn" />
      </div>

      {r.error_message && (
        <div className="mt-4 flex gap-2 rounded-xl border border-critical/30 bg-critical/[0.06] px-4 py-3 text-[13px] text-text-2">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-critical" /> {r.error_message}
        </div>
      )}
      {(incident_ids.length > 0 || r.batch_id || retries.length > 0) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted">
          {r.batch_id && <span>Batch <Mono>{r.batch_id}</Mono></span>}
          {incident_ids.map((i) => <Link key={i} href={`/incidents/${i}`}><Badge tone="critical"><ShieldAlert className="h-3 w-3" />{i}</Badge></Link>)}
          {retries.length > 0 && <span className="ml-2">Retry chain: {retries.map((x) => <Link key={x.id} href={`/runs/${x.id}`} className={cn("mx-1 font-mono", x.id === r.id ? "text-text" : "text-accent")}>{shortId(x.id)} ({x.status.toLowerCase()})</Link>)}</span>}
        </div>
      )}

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Quality check results" description={`${qr.length} checks executed against this batch`} />
          <ul className="divide-y divide-border/70 border-t border-border">
            {qr.length === 0 && <li className="px-5 py-6 text-center text-xs text-muted">No checks recorded (run failed before auditing).</li>}
            {qr.map((c) => (
              <li key={c.id} className="flex items-start gap-3 px-5 py-2.5">
                {c.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" /> : c.severity === "WARN" ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-critical" />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[12.5px] text-text">
                    {titleCase(c.check_type ?? "")}{c.column_name && <Mono className="text-[11.5px]">{c.column_name}</Mono>}
                    {c.severity === "WARN" && <Badge tone="warning">warn</Badge>}
                    <span className="ml-auto text-[10.5px] tabular text-faint">{ms(c.duration_ms)}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-muted">{c.message}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Structured logs" description="Persisted per run (run_logs table)" />
          <div className="max-h-[560px] overflow-y-auto border-t border-border bg-bg/50 p-3 font-mono text-[11.5px] leading-relaxed">
            {logs.map((l) => (
              <div key={l.id} className="grid grid-cols-[72px_50px_150px_1fr] gap-2 rounded px-1 hover:bg-surface-2">
                <span className="text-faint">{time(l.ts)}</span>
                <span className={l.level === "ERROR" ? "text-critical" : l.level === "WARN" ? "text-warning" : "text-muted"}>{l.level}</span>
                <span className="truncate text-accent-2">{l.event}</span>
                <span className="break-words text-text-2">{l.message}
                  {Object.keys(l.context).length > 0 && <span className="text-faint"> {Object.entries(l.context).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" ")}</span>}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: "critical" }) {
  return (
    <Card className="p-3.5">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={cn("mt-1 text-[17px] font-semibold tabular", tone === "critical" ? "text-critical" : "text-text")}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[10.5px] text-faint">{sub}</div>}
    </Card>
  );
}
