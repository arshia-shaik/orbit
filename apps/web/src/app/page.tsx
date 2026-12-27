"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity, Boxes, CheckCircle2, ChevronDown, Database, FlaskConical, Gauge, ShieldAlert, ShieldCheck, Timer, XCircle,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import {
  AssetHealthMeter, DurationChart, QualityTrendChart, RecordsChart, RunHealthChart, SeverityBars, Sparkline,
} from "@/components/charts/overview-charts";
import { IncidentTable } from "@/components/incidents/incident-table";
import { HowItWorks } from "@/components/overview/how-it-works";
import { PlatformHero } from "@/components/overview/platform-hero";
import { CountUp } from "@/components/ui/count-up";
import {
  ButtonLink, Card, CardHeader, EmptyState, ErrorState, Segmented, Skeleton, Tip,
} from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { ago, cn, compact, ms, num, pct } from "@/lib/format";
import { useLive } from "@/lib/live";

export default function MissionControl() {
  const [range, setRange] = useState("14d");
  const [details, setDetails] = useState(false);
  const q = useQuery({ queryKey: ["overview", range], queryFn: () => api.overview(range) });
  const d = q.data;

  return (
    <>
      <h1 className="sr-only">Overview</h1>

      {q.isError ? (
        <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>
      ) : (
        <div className="space-y-5">
          <PlatformHero overview={d} />
          <HowItWorks />

          <section className="grid gap-5 xl:grid-cols-3">
            <Card className="min-w-0 xl:col-span-2">
              <CardHeader title="Recent problems" description="Every problem ORBIT caught. Open one to see the evidence, the proposed fix and its history."
                action={<ButtonLink href="/incidents" size="sm" variant="ghost">View all</ButtonLink>} />
              {!d ? <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
                : d.recent_incidents.length ? <IncidentTable incidents={d.recent_incidents.slice(0, 6)} compact />
                : <EmptyState icon={<ShieldCheck className="h-4.5 w-4.5" />} title="No problems yet"
                    description="Everything has passed so far. Break something on purpose in Chaos Lab to watch ORBIT catch it and fix it."
                    action={<ButtonLink href="/chaos" size="sm" variant="primary"><FlaskConical className="h-3.5 w-3.5" /> Open Chaos Lab</ButtonLink>} />}
            </Card>
            <ActivityFeed />
          </section>

          <section className="rounded-2xl border border-border">
            <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details}
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-5 py-4 text-left hover:bg-surface-2/50">
              <span>
                <span className="block font-display text-[16px] font-semibold text-text">Detailed metrics</span>
                <span className="block text-[12px] text-muted">For engineers: pass rates, detection speed, run history and durations, all from recorded runs.</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-accent">
                {details ? "Hide" : "Show"} <ChevronDown className={cn("h-4 w-4 transition-transform", details && "rotate-180")} />
              </span>
            </button>
            {details && (
          <div className="space-y-5 border-t border-border p-5">
          <div className="flex justify-end">
            <Segmented value={range} onChange={setRange}
              options={[{ value: "7d", label: "Last 7 days" }, { value: "14d", label: "14 days" }, { value: "30d", label: "30 days" }, { value: "all", label: "All" }]} />
          </div>
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" aria-label="Key metrics">
            {!d ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[118px] rounded-xl" />) : (
              <>
                <Kpi icon={<Boxes />} label="Monitored assets" value={<CountUp value={d.kpis.monitored_assets} />}
                  sub={`${d.asset_health.find((a) => a.status === "HEALTHY")?.count ?? 0} healthy`} />
                <Kpi icon={<CheckCircle2 />} label="Healthy pipelines"
                  value={<><CountUp value={d.kpis.healthy_pipelines} /><span className="text-lg text-faint">/{d.kpis.total_pipelines}</span></>}
                  sub="latest run succeeded" tone={d.kpis.healthy_pipelines < d.kpis.total_pipelines ? "warning" : "good"} />
                <Kpi icon={<ShieldAlert />} label="Active incidents" value={<CountUp value={d.kpis.active_incidents} />}
                  tone={d.kpis.active_by_severity.CRITICAL + d.kpis.active_by_severity.HIGH > 0 ? "critical" : d.kpis.active_incidents ? "warning" : "good"}
                  sub={d.kpis.active_incidents ? `${d.kpis.active_by_severity.CRITICAL} critical · ${d.kpis.active_by_severity.HIGH} high` : "nothing open"} href="/incidents" />
                <Kpi icon={<Gauge />} label="Quality pass rate" value={d.kpis.quality_pass_rate == null ? "—" : <CountUp value={d.kpis.quality_pass_rate} format={(n) => pct(n)} />}
                  sub={`${compact(d.kpis.checks_executed)} checks executed`}
                  spark={d.timeline.map((t) => t.quality_pass_rate ?? 1)} sparkColor="var(--series-1)" />
                <Kpi icon={<Timer />} label="Detection latency" value={d.kpis.avg_detection_latency_ms == null ? "—" : <CountUp value={d.kpis.avg_detection_latency_ms} format={(n) => ms(n)} />}
                  sub={d.kpis.detection_samples ? `landing → incident · n=${d.kpis.detection_samples}` : "no incidents in range"}
                  hint="Wall-clock time from a batch landing in the sandbox to the incident being persisted." />
                <Kpi icon={<XCircle />} label="Failed pipeline runs" value={<CountUp value={d.kpis.failed_runs} />}
                  sub={`of ${num(d.kpis.total_runs)} runs in range`} tone={d.kpis.failed_runs ? "critical" : undefined} href="/pipelines"
                  spark={d.timeline.map((t) => t.runs_failed)} sparkColor="var(--critical)" />
              </>
            )}
          </section>

          <section className="grid gap-5 xl:grid-cols-3">
            <ChartCard className="xl:col-span-2" title="Pipeline health over time" description="Runs per business date, by outcome" loading={!d}>
              {d && (d.timeline.length ? <RunHealthChart data={d.timeline} /> : <Empty />)}
            </ChartCard>
            <ChartCard title="Incidents by severity" description={`Detected in range · ${d?.incidents_by_severity.reduce((a, x) => a + x.count, 0) ?? 0} total`} loading={!d}>
              {d && <SeverityBars data={d.incidents_by_severity} />}
              {d && d.incidents_by_category.length > 0 && (
                <div className="border-t border-border px-5 py-3">
                  <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">By category</div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.incidents_by_category.map((c) => (
                      <span key={c.category} className="rounded-md border border-border bg-surface-2 px-2 py-1 text-[11px] text-text-2">
                        {c.category.toLowerCase().replaceAll("_", " ")} <span className="ml-1 font-medium tabular text-text">{c.count}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </ChartCard>
          </section>

          <section className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
            <ChartCard title="Data quality trend" description="Share of contract checks passing per business date" loading={!d}>
              {d && (d.timeline.length ? <QualityTrendChart data={d.timeline} /> : <Empty />)}
            </ChartCard>
            <ChartCard title="Records ingested" description="Rows landed per business date (all sources)" loading={!d}>
              {d && (d.timeline.length ? <RecordsChart data={d.timeline} /> : <Empty />)}
            </ChartCard>
            <ChartCard title="Asset health distribution" description="Derived from open incidents + lineage traversal" loading={!d} className="lg:col-span-2 xl:col-span-1">
              {d && <AssetHealthMeter data={d.asset_health} />}
              <div className="border-t border-border px-5 py-3 text-[11px] leading-relaxed text-muted">
                <span className="text-text-2">Potentially impacted</span> means downstream of a failure — a risk signal, not proof of corruption.
              </div>
            </ChartCard>
          </section>

          <section className="grid gap-5 lg:grid-cols-2">
            <ChartCard title="Pipeline execution duration" description="Average wall-clock per run, in range" loading={!d}>
              {d && (d.pipeline_durations.length ? <DurationChart data={d.pipeline_durations} /> : <Empty />)}
            </ChartCard>
          </section>
          </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function Kpi({ icon, label, value, sub, tone, spark, sparkColor, href, hint }: {
  icon: ReactNode; label: string; value: ReactNode; sub: string; tone?: "critical" | "warning" | "good"; spark?: number[]; sparkColor?: string; href?: string; hint?: string;
}) {
  const c = tone ? `var(--${tone})` : "var(--accent-2)";
  const body = (
    <Card className={cn("group flex h-full flex-col overflow-hidden p-4 transition-transform duration-300", href && "hover:-translate-y-0.5")}>
      <div className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full opacity-[0.14] blur-2xl transition-opacity duration-500 group-hover:opacity-30" style={{ background: c }} aria-hidden />
      <div className="flex items-center gap-2.5 text-xs text-muted">
        <span className="grid h-7 w-7 place-items-center rounded-lg border [&>svg]:h-3.5 [&>svg]:w-3.5"
          style={{ color: c, borderColor: `color-mix(in oklab, ${c} 30%, transparent)`, background: `color-mix(in oklab, ${c} 10%, transparent)` }}>{icon}</span>
        {label}
      </div>
      <div className={cn("font-display mt-3.5 text-[30px] font-semibold leading-none tabular",
        tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-text")}>{value}</div>
      <div className="mt-2 truncate text-[11px] text-faint">{sub}</div>
      {spark && new Set(spark).size > 1 && <div className="pointer-events-none -mx-4 -mb-4 mt-auto pt-2" aria-hidden><Sparkline values={spark} color={sparkColor} /></div>}
    </Card>
  );
  const wrapped = href ? <Link href={href} className="block h-full">{body}</Link> : body;
  return hint ? <Tip content={hint}><div className="h-full">{wrapped}</div></Tip> : wrapped;
}

function ChartCard({ title, description, children, loading, className }: {
  title: string; description?: string; children?: ReactNode; loading?: boolean; className?: string;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader title={title} description={description} />
      <div className="flex-1">{loading ? <div className="px-5 pb-5"><Skeleton className="h-[220px]" /></div> : children}</div>
    </Card>
  );
}

const Empty = () => <EmptyState title="No data in this range" description="Widen the time range or run a platform cycle." />;

const ACTOR: Record<string, string> = {
  "system:orchestrator": "Scheduler", "system:detector": "Detector", "ai:investigator": "Investigator",
  "system:remediation-engine": "Fix engine", "system:chaos-lab": "Chaos Lab", "system:ai-gateway": "AI gateway",
};
const TEMPLATE: Record<string, string> = {
  QUARANTINE_INVALID: "quarantining the invalid rows", DEDUPLICATE: "removing duplicates", SAFE_TYPE_CAST: "a safe type fix",
  REPLAY_BATCH: "re-delivering the batch",
};
/** Readable audit text: template names in words, internal ids dropped (they stay in the audit API). */
const plain = (m: string) => m.replace(/\s*\((?:exe|inv|aid|plan|run)_[a-z0-9]+\)/g, "")
  .replace(/\b(QUARANTINE_INVALID|DEDUPLICATE|SAFE_TYPE_CAST|REPLAY_BATCH)\b/g, (t) => TEMPLATE[t]);
const who = (actor: string) => ACTOR[actor] ?? (actor.startsWith("user:") ? `You (${actor.slice(5)})` : actor);

function ActivityFeed() {
  const { events } = useLive();
  const { data } = useQuery({ queryKey: ["audit", "feed"], queryFn: () => api.audit({ page_size: 12 }) });
  const items = [...events, ...(data?.items ?? [])].filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i)
    .filter((e) => !e.action.startsWith("run.success")).slice(0, 8);
  return (
    <Card className="min-w-0">
      <CardHeader title="What just happened" description="Every action is recorded, with who or what did it" icon={<Activity className="h-3.5 w-3.5 text-faint" />} />
      {items.length === 0 ? <EmptyState title="No activity yet" icon={<Database className="h-4.5 w-4.5" />} /> : (
        <ul className="divide-y divide-border/70 border-t border-border">
          {items.map((e) => (
            <li key={e.id} className="px-5 py-2.5 text-xs">
              <p className="line-clamp-2 leading-snug text-text-2">
                {e.incident_id ? <Link className="hover:text-accent" href={`/incidents/${e.incident_id}`}>{plain(e.message)}</Link> : plain(e.message)}
              </p>
              <p className="mt-0.5 text-[11px] text-faint">{who(e.actor)} · {ago(e.ts)}{e.incident_id && <> · {e.incident_id}</>}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
