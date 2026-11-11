"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity, Boxes, CheckCircle2, Database, FlaskConical, Gauge, ShieldAlert, ShieldCheck, Timer, XCircle,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import {
  AssetHealthMeter, DurationChart, QualityTrendChart, RecordsChart, RunHealthChart, SeverityBars, Sparkline,
} from "@/components/charts/overview-charts";
import { IncidentTable } from "@/components/incidents/incident-table";
import { PlatformHero } from "@/components/overview/platform-hero";
import {
  ButtonLink, Card, CardHeader, EmptyState, ErrorState, PageHeader, Segmented, Skeleton, Tip,
} from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { ago, cn, compact, ms, num, pct } from "@/lib/format";
import { useLive } from "@/lib/live";

export default function MissionControl() {
  const [range, setRange] = useState("14d");
  const q = useQuery({ queryKey: ["overview", range], queryFn: () => api.overview(range) });
  const d = q.data;

  return (
    <>
      <PageHeader
        eyebrow="Mission Control"
        title="Platform health"
        description="Every figure on this page is aggregated from persisted pipeline runs, check results and incidents — nothing is hard-coded."
        actions={
          <Segmented value={range} onChange={setRange}
            options={[{ value: "7d", label: "7d" }, { value: "14d", label: "14d" }, { value: "30d", label: "30d" }, { value: "all", label: "All" }]} />
        }
      />

      {q.isError ? (
        <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>
      ) : (
        <div className="space-y-5">
          <PlatformHero overview={d} />
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" aria-label="Key metrics">
            {!d ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[118px] rounded-xl" />) : (
              <>
                <Kpi icon={<Boxes />} label="Monitored assets" value={num(d.kpis.monitored_assets)}
                  sub={`${d.asset_health.find((a) => a.status === "HEALTHY")?.count ?? 0} healthy`} />
                <Kpi icon={<CheckCircle2 />} label="Healthy pipelines"
                  value={<>{d.kpis.healthy_pipelines}<span className="text-base text-faint">/{d.kpis.total_pipelines}</span></>}
                  sub="latest run succeeded" tone={d.kpis.healthy_pipelines < d.kpis.total_pipelines ? "warning" : undefined} />
                <Kpi icon={<ShieldAlert />} label="Active incidents" value={num(d.kpis.active_incidents)}
                  tone={d.kpis.active_by_severity.CRITICAL + d.kpis.active_by_severity.HIGH > 0 ? "critical" : d.kpis.active_incidents ? "warning" : undefined}
                  sub={d.kpis.active_incidents ? `${d.kpis.active_by_severity.CRITICAL} critical · ${d.kpis.active_by_severity.HIGH} high` : "nothing open"} href="/incidents" />
                <Kpi icon={<Gauge />} label="Quality pass rate" value={pct(d.kpis.quality_pass_rate)}
                  sub={`${compact(d.kpis.checks_executed)} checks executed`}
                  spark={d.timeline.map((t) => t.quality_pass_rate ?? 1)} sparkColor="var(--series-1)" />
                <Kpi icon={<Timer />} label="Avg detection latency" value={ms(d.kpis.avg_detection_latency_ms)}
                  sub={d.kpis.detection_samples ? `landing → incident · n=${d.kpis.detection_samples}` : "no incidents in range"}
                  hint="Wall-clock time from a batch landing in the sandbox to the incident being persisted." />
                <Kpi icon={<XCircle />} label="Failed pipeline runs" value={num(d.kpis.failed_runs)}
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

          <section className="grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Recent incidents" description="Click a row to open the investigation workbench"
                action={<ButtonLink href="/incidents" size="sm" variant="ghost">View all</ButtonLink>} />
              {!d ? <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
                : d.recent_incidents.length ? <IncidentTable incidents={d.recent_incidents.slice(0, 6)} compact />
                : <EmptyState icon={<ShieldCheck className="h-4.5 w-4.5" />} title="No incidents yet"
                    description="The platform is healthy. Inject a controlled failure in the Chaos Lab to watch ORBIT detect and recover from it."
                    action={<ButtonLink href="/chaos" size="sm" variant="primary"><FlaskConical className="h-3.5 w-3.5" /> Open Chaos Lab</ButtonLink>} />}
            </Card>
            <ChartCard title="Pipeline execution duration" description="Average wall-clock per run, in range" loading={!d}>
              {d && (d.pipeline_durations.length ? <DurationChart data={d.pipeline_durations} /> : <Empty />)}
            </ChartCard>
          </section>

          <ActivityFeed />
        </div>
      )}
    </>
  );
}

function Kpi({ icon, label, value, sub, tone, spark, sparkColor, href, hint }: {
  icon: ReactNode; label: string; value: ReactNode; sub: string; tone?: "critical" | "warning"; spark?: number[]; sparkColor?: string; href?: string; hint?: string;
}) {
  const body = (
    <Card className={cn("relative flex h-full flex-col overflow-hidden p-4 transition-colors", href && "hover:-translate-y-px hover:border-border-strong")}>
      <div className="flex items-center gap-2 text-xs text-muted">
        <span className={cn("[&>svg]:h-3.5 [&>svg]:w-3.5", tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-faint")}>{icon}</span>
        {label}
      </div>
      <div className={cn("mt-2.5 text-[26px] font-semibold leading-none tracking-tight tabular",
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

function ActivityFeed() {
  const { events } = useLive();
  const { data } = useQuery({ queryKey: ["audit", "feed"], queryFn: () => api.audit({ page_size: 12 }) });
  const items = [...events, ...(data?.items ?? [])].filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i)
    .filter((e) => !e.action.startsWith("run.success")).slice(0, 10);
  return (
    <Card>
      <CardHeader title="Recent activity" description="Append-only audit trail — every action records who or what performed it" icon={<Activity className="h-3.5 w-3.5 text-faint" />} />
      {items.length === 0 ? <EmptyState title="No activity yet" icon={<Database className="h-4.5 w-4.5" />} /> : (
        <ul className="divide-y divide-border/70 border-t border-border">
          {items.map((e) => (
            <li key={e.id} className="grid grid-cols-[110px_1fr_auto] items-center gap-4 px-5 py-2.5 text-xs max-md:grid-cols-[1fr_auto]">
              <span className="font-mono text-[11px] text-faint max-md:hidden">{e.action}</span>
              <span className="truncate text-text-2">
                {e.incident_id ? <Link className="hover:text-accent" href={`/incidents/${e.incident_id}`}>{e.message}</Link> : e.message}
              </span>
              <span className="whitespace-nowrap text-[11px] text-faint">{e.actor} · {ago(e.ts)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
