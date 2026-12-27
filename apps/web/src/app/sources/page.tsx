"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight, Boxes, CheckCircle2, Cloud, Database, FolderInput, GitBranch, LayoutDashboard, Radio,
  ShieldCheck, Workflow,
} from "lucide-react";
import Link from "next/link";

import { Badge, Card, CardHeader, ErrorState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { RunStatusBadge } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, bizDate, num } from "@/lib/format";

const JOURNEY = [
  { icon: Database, title: "Source system", body: "Shop, payment processor, warehouse: where the data is created." },
  { icon: FolderInput, title: "Landing zone", body: "Each delivery arrives as one file. Nothing is trusted yet." },
  { icon: ShieldCheck, title: "ORBIT checks", body: "Every file is tested against its contract. Failures are held back." },
  { icon: LayoutDashboard, title: "Clean data and dashboards", body: "Only checked data is published and used by reports." },
];

/** Connectors that do not exist yet. Shown so the integration path is clear, and labelled as such. */
const ROADMAP = [
  { icon: Cloud, title: "Cloud storage", body: "Watch an S3, GCS or Azure bucket instead of a local folder. Same file convention." },
  { icon: Workflow, title: "Airflow or Dagster", body: "The orchestrator lands the file, then asks ORBIT to run a cycle, so checks happen right after delivery." },
  { icon: GitBranch, title: "dbt and OpenLineage", body: "Import model lineage automatically instead of declaring it, so the data map stays complete." },
  { icon: Radio, title: "Kafka streams", body: "Collect events into small time-boxed batches, then check each batch like a file." },
];

export default function SourcesPage() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const pipelines = useQuery({ queryKey: ["pipelines"], queryFn: api.pipelines });
  const ingestion = pipelines.data?.filter((p) => p.kind === "INGESTION") ?? [];
  const contract = (name: string | null) => settings.data?.contracts.find((c) => c.name === name);

  return (
    <>
      <PageHeader eyebrow="Data sources" title="Where the data comes from"
        description="Five source systems deliver data every day. In this sandbox they are simulated, but they enter ORBIT the same way a real system would." />

      <section aria-labelledby="journey-title">
        <h2 id="journey-title" className="font-display text-[19px] font-semibold text-text">The journey of one delivery</h2>
        <ol className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {JOURNEY.map((j, i) => (
            <li key={j.title} className="relative">
              {i < JOURNEY.length - 1 && <ArrowRight aria-hidden className="absolute top-1/2 -right-3 z-10 hidden h-4 w-4 -translate-y-1/2 text-faint xl:block" />}
              <Card className="h-full p-4">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/10 text-accent"><j.icon className="h-4 w-4" /></span>
                <h3 className="mt-3 text-[14px] font-semibold text-text">{i + 1}. {j.title}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{j.body}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <Card className="mt-6">
        <CardHeader title="Connected sources"
          description={settings.data ? <>Simulated by ORBIT&apos;s data generator (seed {settings.data.profile.seed}): the same seed always produces the same data.</> : "Loading…"} />
        {pipelines.isError ? <ErrorState error={pipelines.error} retry={() => pipelines.refetch()} />
          : !pipelines.data ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-[13px]">
                <thead>
                  <tr className="border-y border-border text-[11px] uppercase tracking-wider text-faint">
                    <th className="px-5 py-2.5 font-medium">Source system</th>
                    <th className="px-3 py-2.5 font-medium">Data</th>
                    <th className="px-3 py-2.5 font-medium">Delivers</th>
                    <th className="px-3 py-2.5 font-medium">Owner</th>
                    <th className="px-3 py-2.5 font-medium">Rules</th>
                    <th className="px-5 py-2.5 font-medium">Last delivery</th>
                  </tr>
                </thead>
                <tbody>
                  {ingestion.map((p) => {
                    const c = contract(p.contract_name);
                    return (
                      <tr key={p.id} className="border-b border-border/70 last:border-0">
                        <td className="px-5 py-3">
                          <div className="font-medium text-text">{p.source.split("·")[0].trim()}</div>
                          <div className="text-[11.5px] text-muted">{p.source.split("·")[1]?.trim()}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-text-2">{p.contract_name}</td>
                        <td className="px-3 py-3 text-xs text-text-2">{c?.cadence === "daily" ? "Every day" : "One snapshot"}</td>
                        <td className="px-3 py-3 text-xs text-muted">{c?.owner ?? "-"}</td>
                        <td className="px-3 py-3 text-xs">
                          {c ? <Link href="/settings" className="text-text-2 hover:text-accent">v{c.version} · {c.columns} columns</Link> : "-"}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <RunStatusBadge status={p.status} />
                            <span className="text-xs text-muted">{ago(p.last_run?.finished_at)} · {num(p.last_run?.input_rows)} rows · {bizDate(p.last_run?.business_date)}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Card>

      <section className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Connect a real pipeline" description={<span className="inline-flex items-center gap-1.5"><Badge tone="good"><CheckCircle2 className="h-3 w-3" />Works today</Badge>Three steps. Checks, incidents and fixes work unchanged.</span>} />
          <ol className="space-y-4 px-5 pb-5 text-[13px]">
            <li className="flex gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-[12px] font-semibold text-accent">1</span>
              <div className="min-w-0">
                <p className="font-medium text-text">Describe the data in a contract</p>
                <p className="text-muted">Columns, types, the key, and the rules each delivery must pass. Then register the name: one line in <span className="font-mono text-[11.5px]">services/contracts.py</span> (load order) and one in <span className="font-mono text-[11.5px]">services/catalog.py</span> (display name).</p>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed text-text-2">{`# pipelines/contracts/refunds.yaml
name: refunds
version: 1
owner: finance-data@company.example
description: Daily refunds from the payment processor.
cadence: daily
freshness: {max_lag_days: 0}
primary_key: refund_id
columns:
  - {name: refund_id, type: BIGINT, nullable: false}
  - {name: order_id,  type: BIGINT, nullable: false}
  - {name: amount,    type: DOUBLE, nullable: false, min: 0}
foreign_keys:
  - {column: order_id, references: orders.order_id}`}</pre>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-[12px] font-semibold text-accent">2</span>
              <div className="min-w-0">
                <p className="font-medium text-text">Deliver each batch as a file</p>
                <p className="text-muted">Any tool that can write Parquet (Spark, pandas, an export job) drops one file per day:</p>
                <p className="mt-1.5 break-all rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-[11.5px] text-text-2">data/workspaces/sandbox/landing/refunds/refunds__2026-10-16.parquet</p>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-[12px] font-semibold text-accent">3</span>
              <div className="min-w-0">
                <p className="font-medium text-text">ORBIT takes it from there</p>
                <p className="text-muted">On the next cycle the file is checked, held or published, and gets the same incidents, investigation and approved fixes as the built-in sources. Re-delivering the same file is ignored (it is fingerprinted).</p>
              </div>
            </li>
          </ol>
        </Card>

        <Card>
          <CardHeader title="Planned connectors" description={<span className="inline-flex items-center gap-1.5"><Badge tone="neutral">Not built yet</Badge>How bigger setups would plug in, using the same contract and checks.</span>} />
          <ul className="space-y-3 px-5 pb-5">
            {ROADMAP.map((r) => (
              <li key={r.title} className="flex gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-faint"><r.icon className="h-4 w-4" /></span>
                <div>
                  <p className="text-[13px] font-medium text-text">{r.title}</p>
                  <p className="text-[12.5px] leading-relaxed text-muted">{r.body}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2 border-t border-border px-5 py-3 text-[12px] text-muted">
            <Boxes className="h-3.5 w-3.5 text-faint" />Every connector ends at the same place: a file in the landing zone, checked against a contract.
          </div>
        </Card>
      </section>
    </>
  );
}
