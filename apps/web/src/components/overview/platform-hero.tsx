"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowRight, FlaskConical } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";

import { TYPE_META } from "@/components/lineage/asset-node";
import { AutopilotButton } from "@/components/shell/autopilot-dock";
import { ButtonLink, Skeleton, Tip } from "@/components/ui/primitives";
import { HEALTH, toneVar } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, bizDate, cn } from "@/lib/format";
import type { HealthStatus, LineageNode, Overview } from "@/lib/types";

const STAGES = ["SOURCE", "RAW", "CURATED", "TRANSFORMATION", "ANALYTICS", "DASHBOARD"] as const;
const STAGE_LABEL: Record<(typeof STAGES)[number], string> = {
  SOURCE: "Sources", RAW: "Raw", CURATED: "Curated", TRANSFORMATION: "Models", ANALYTICS: "Marts", DASHBOARD: "BI",
};
const ORDER: HealthStatus[] = ["FAILED", "POTENTIALLY_IMPACTED", "UNKNOWN", "HEALTHY"];

/**
 * Mission Control hero: a one-sentence platform verdict plus a stage-by-stage map of
 * every lineage asset, coloured by the health the backend computed for it.
 */
export function PlatformHero({ overview }: { overview?: Overview }) {
  const lineage = useQuery({ queryKey: ["lineage"], queryFn: api.lineage });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const k = overview?.kpis;
  const severe = k ? k.active_by_severity.CRITICAL + k.active_by_severity.HIGH : 0;
  const tone = !k ? "neutral" : severe ? "critical" : k.active_incidents ? "warning" : "good";
  const headline = !k ? "Loading platform state…"
    : k.active_incidents === 0 ? "All systems operational"
    : `${k.active_incidents} incident${k.active_incidents === 1 ? "" : "s"} need${k.active_incidents === 1 ? "s" : ""} attention`;
  const failedAsset = lineage.data?.nodes.find((n) => n.health?.status === "FAILED");

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-card" aria-label="Platform status">
      {/* ambient glow keyed to platform state */}
      <div className="pointer-events-none absolute -left-24 -top-32 h-72 w-72 rounded-full opacity-[0.18] blur-3xl transition-colors duration-700"
        style={{ background: `var(--${tone === "neutral" ? "accent" : tone})` }} aria-hidden />
      <div className="pointer-events-none absolute inset-0 hero-grid opacity-60" aria-hidden />

      <div className="relative grid gap-6 p-6 xl:grid-cols-[minmax(0,0.78fr)_minmax(0,1.5fr)] xl:items-center">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5">
              {tone !== "good" && tone !== "neutral" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: `var(--${tone})` }} />}
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full" style={{ background: `var(--${tone === "neutral" ? "neutral" : tone})` }} />
            </span>
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Platform status</span>
          </div>
          <h2 className="mt-3 text-[28px] font-semibold leading-[1.1] tracking-tight text-text sm:text-[32px]">{headline}</h2>
          <div className="mt-2.5 max-w-[46ch] text-[13px] leading-relaxed text-muted">
            {k ? <>
              {failedAsset
                ? <><Link href={`/lineage?asset=${failedAsset.id}`} className="font-mono text-text-2 hover:text-accent">{failedAsset.id}</Link> failed its contract — the batch was held, so downstream tables still serve the last good data. </>
                : <>Every contract check on the latest batches passed and nothing is being held. </>}
              Business date <span className="text-text-2">{bizDate(overview!.business_date)}</span>, last cycle {ago(overview!.last_sync_at)}.
            </> : <Skeleton className="h-10 w-80" />}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {!health.data?.read_only && <AutopilotButton size="md" label="Watch a recovery" className="border-accent/40 bg-accent/10 text-accent hover:bg-accent/15" />}
            {k && k.active_incidents > 0
              ? <ButtonLink href="/incidents" variant="secondary">Triage incidents <ArrowRight className="h-3.5 w-3.5" /></ButtonLink>
              : <ButtonLink href="/chaos" variant="secondary"><FlaskConical className="h-3.5 w-3.5" /> Inject a fault</ButtonLink>}
          </div>
        </div>

        <FlowMap nodes={lineage.data?.nodes} />
      </div>
    </section>
  );
}

function FlowMap({ nodes }: { nodes?: LineageNode[] }) {
  if (!nodes) return <Skeleton className="h-[148px] rounded-xl" />;
  const byStage = STAGES.map((s) => nodes.filter((n) => n.asset_type === s)
    .sort((a, b) => ORDER.indexOf(a.health?.status ?? "UNKNOWN") - ORDER.indexOf(b.health?.status ?? "UNKNOWN")));
  return (
    <div className="rounded-xl border border-border bg-surface-2/70 p-4 backdrop-blur-sm">
      <div className="mb-3 flex items-center justify-between text-[11px] text-muted">
        <span className="font-medium text-text-2">Data flow · {nodes.length} assets</span>
        <span className="hidden gap-3 sm:flex">
          {(["HEALTHY", "POTENTIALLY_IMPACTED", "FAILED"] as HealthStatus[]).map((s) => {
            const m = HEALTH[s];
            return <span key={s} className="inline-flex items-center gap-1"><m.icon className="h-3 w-3" style={{ color: toneVar[m.tone] }} />{m.label}</span>;
          })}
        </span>
      </div>
      <div className="flex items-stretch">
        {STAGES.map((s, i) => {
          const items = byStage[i];
          const worst = items.find((n) => n.health?.status === "FAILED") ? "FAILED"
            : items.find((n) => n.health?.status === "POTENTIALLY_IMPACTED") ? "POTENTIALLY_IMPACTED" : "HEALTHY";
          const Icon = TYPE_META[s].icon;
          const next = byStage[i + 1];
          const hot = next && worst !== "HEALTHY";
          return (
            <Fragment key={s}>
              <Link href="/lineage" className="group min-w-0 flex-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-surface-3/70">
                <div className="flex items-center gap-1.5 text-[11px] text-muted group-hover:text-text-2">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-faint" /><span className="truncate max-sm:hidden">{STAGE_LABEL[s]}</span>
                </div>
                <div className="mt-1 text-[20px] font-semibold leading-none tabular text-text">{items.length}</div>
                <div className="mt-2.5 flex flex-wrap gap-[3px]">
                  {items.map((n, j) => {
                    const st = n.health?.status ?? "UNKNOWN";
                    return (
                      <Tip key={n.id} content={<span><span className="font-mono">{n.id}</span> · {HEALTH[st].label}</span>}>
                        <motion.span initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.04 * (i * 3 + j), type: "spring", stiffness: 500, damping: 26 }}
                          className={cn("block h-3 w-3 rounded-[3px]", st === "FAILED" && "animate-pulse-ring text-critical")}
                          style={{ background: toneVar[HEALTH[st].tone], opacity: st === "HEALTHY" ? 0.75 : 1 }} />
                      </Tip>
                    );
                  })}
                </div>
              </Link>
              {next && (
                <div className="relative mt-[27px] h-[2px] w-4 shrink-0 overflow-hidden rounded-full sm:w-7" aria-hidden>
                  <div className={cn("flow-line absolute inset-0", hot && "flow-line-hot")} />
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
