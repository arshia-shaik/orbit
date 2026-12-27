"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowRight, FlaskConical } from "lucide-react";
import Link from "next/link";

import { AutopilotButton } from "@/components/shell/autopilot-dock";
import { ButtonLink, Skeleton } from "@/components/ui/primitives";
import { HEALTH, toneVar } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, bizDate } from "@/lib/format";
import type { HealthStatus, LineageNode, Overview } from "@/lib/types";

import { OrbitMap, RINGS } from "./orbit-map";

/**
 * Mission Control hero: a one-sentence platform verdict, a per-layer health ledger and the
 * orbit map of every lineage asset — all computed by the backend.
 */
export function PlatformHero({ overview }: { overview?: Overview }) {
  const lineage = useQuery({ queryKey: ["lineage"], queryFn: api.lineage });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const k = overview?.kpis;
  const severe = k ? k.active_by_severity.CRITICAL + k.active_by_severity.HIGH : 0;
  const tone = !k ? "accent" : severe ? "critical" : k.active_incidents ? "warning" : "good";
  const glow = tone === "good" ? "accent" : tone;
  const headline = !k ? "Checking your data…"
    : k.active_incidents === 0 ? <>Your data is <span className="bg-gradient-to-r from-accent to-accent-2 bg-clip-text text-transparent">healthy</span></>
    : <>{k.active_incidents} problem{k.active_incidents === 1 ? "" : "s"} <span className={severe ? "text-critical" : "text-warning"}>need{k.active_incidents === 1 ? "s" : ""} your attention</span></>;
  const nodes = lineage.data?.nodes;
  const failedAsset = nodes?.find((n) => n.health?.status === "FAILED");
  const atRisk = nodes?.filter((n) => n.asset_type === "DASHBOARD" && n.health?.status !== "HEALTHY").length ?? 0;
  const openIncident = overview?.recent_incidents.find((i) => i.status !== "RESOLVED");

  return (
    <section className="glass relative overflow-hidden rounded-3xl border shadow-card" aria-label="Platform status">
      <div className="pointer-events-none absolute -left-32 -top-40 h-[420px] w-[420px] rounded-full opacity-20 blur-[100px] transition-colors duration-1000"
        style={{ background: `var(--${glow})` }} aria-hidden />
      <div className="pointer-events-none absolute -bottom-40 right-10 h-[380px] w-[380px] rounded-full bg-accent-2 opacity-[0.12] blur-[100px]" aria-hidden />
      <div className="pointer-events-none absolute inset-0 hero-grid" aria-hidden />

      <div className="relative grid items-center gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-border-strong bg-surface-2/60 px-3 py-1 backdrop-blur">
            <span className="relative flex h-2 w-2">
              {tone !== "good" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70" style={{ background: `var(--${tone})` }} />}
              <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: `var(--${tone})`, boxShadow: `0 0 10px var(--${tone})` }} />
            </span>
            <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-text-2">Live status</span>
          </div>
          <p className="mt-4 text-[13px] text-muted">ORBIT keeps broken data out of your dashboards, then helps you fix it safely.</p>

          <motion.h2 key={String(k?.active_incidents)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.2, 0.7, 0.2, 1] }}
            className="font-display mt-2 text-[38px] font-semibold leading-[1.02] text-text sm:text-[48px]">
            {headline}
          </motion.h2>

          <div className="mt-4 max-w-[52ch] text-[14px] leading-relaxed text-muted">
            {k ? <>
              {failedAsset
                ? <>Today&apos;s delivery of <Link href={`/lineage?asset=${failedAsset.id}`} className="font-mono text-text-2 underline decoration-critical/50 underline-offset-4 hover:text-critical">{failedAsset.id}</Link> failed its checks. ORBIT <span className="text-text-2">held it back</span>, so {atRisk ? `the ${atRisk} dashboard${atRisk === 1 ? "" : "s"} that use it still show` : "dashboards still show"} the last trusted numbers until someone reviews it. </>
                : k.active_incidents
                  ? <>A problem is open but nothing is currently being held back. </>
                  : <>Every delivery passed its checks, so every dashboard shows up-to-date, trusted numbers. </>}
              <span className="text-faint">Data for {bizDate(overview!.business_date)} · checked {ago(overview!.last_sync_at)}.</span>
            </> : <Skeleton className="h-11 w-96" />}
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-2.5">
            {k && k.active_incidents > 0 ? (
              <>
                <ButtonLink href={openIncident ? `/incidents/${openIncident.id}` : "/incidents"} variant="primary" size="lg">
                  Review the problem <ArrowRight className="h-4 w-4" />
                </ButtonLink>
                {!health.data?.read_only && <AutopilotButton size="lg" label="Watch a recovery" variant="secondary" />}
              </>
            ) : (
              <>
                {!health.data?.read_only && <AutopilotButton size="lg" label="Watch a recovery (25 s demo)" variant="primary" />}
                <ButtonLink href="/chaos" variant="secondary" size="lg"><FlaskConical className="h-4 w-4" /> Break something on purpose</ButtonLink>
              </>
            )}
          </div>

          {nodes ? <LayerLedger nodes={nodes} /> : <Skeleton className="mt-8 h-[92px] rounded-xl" />}
        </div>

        <figure className="relative mx-auto w-full max-w-[440px]">
          {nodes ? <OrbitMap nodes={nodes} /> : <Skeleton className="aspect-square w-full rounded-full" />}
          <figcaption className="mt-2 text-center text-[11.5px] leading-relaxed text-muted">
            Each dot is one data table. Source systems orbit on the outside, dashboards sit at the centre.
            <span className="mt-1.5 flex flex-wrap justify-center gap-x-3 gap-y-1">
              {(["HEALTHY", "POTENTIALLY_IMPACTED", "FAILED"] as const).map((st) => {
                const m = HEALTH[st];
                return <span key={st} className="inline-flex items-center gap-1" style={{ color: toneVar[m.tone] }}><m.icon className="h-3 w-3" />{st === "POTENTIALLY_IMPACTED" ? "At risk" : m.label}</span>;
              })}
              <span className="text-faint">· hover to inspect, click to open</span>
            </span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

const ORDER: HealthStatus[] = ["FAILED", "POTENTIALLY_IMPACTED", "UNKNOWN", "HEALTHY"];

/** Per-layer counts with a status chip for the worst asset in the layer (icon + label, never colour alone). */
function LayerLedger({ nodes }: { nodes: LineageNode[] }) {
  return (
    <div className="mt-8">
    <div className="mb-2 text-[11.5px] text-muted">Your data flows left to right, from source systems to dashboards</div>
    <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-6">
      {RINGS.map((r, i) => {
        const items = nodes.filter((n) => n.asset_type === r.type);
        const worst = [...items].sort((a, b) => ORDER.indexOf(a.health?.status ?? "UNKNOWN") - ORDER.indexOf(b.health?.status ?? "UNKNOWN"))[0];
        const st = worst?.health?.status ?? "HEALTHY";
        const m = HEALTH[st];
        const bad = items.filter((n) => n.health?.status !== "HEALTHY").length;
        return (
          <motion.div key={r.type} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i }}
            className="bg-surface/85 px-3 py-2.5" title={r.help}>
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-faint">{r.label}</div>
            <div className="font-display mt-1 text-[22px] font-semibold leading-none tabular text-text">{items.length}</div>
            <div className="mt-1.5 inline-flex items-center gap-1 text-[10.5px]" style={{ color: toneVar[m.tone] }}>
              <m.icon className="h-3 w-3" />{bad ? `${bad} ${st === "FAILED" ? "failed" : "at risk"}` : "healthy"}
            </div>
          </motion.div>
        );
      })}
    </div>
    </div>
  );
}
