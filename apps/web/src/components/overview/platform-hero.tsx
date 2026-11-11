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
  const headline = !k ? "Reading platform state…"
    : k.active_incidents === 0 ? <>All systems <span className="bg-gradient-to-r from-accent to-accent-2 bg-clip-text text-transparent">operational</span></>
    : <>{k.active_incidents} incident{k.active_incidents === 1 ? "" : "s"} <span className={severe ? "text-critical" : "text-warning"}>need{k.active_incidents === 1 ? "s" : ""} attention</span></>;
  const nodes = lineage.data?.nodes;
  const failedAsset = nodes?.find((n) => n.health?.status === "FAILED");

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
            <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-text-2">Live platform status</span>
          </div>

          <motion.h2 key={String(k?.active_incidents)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.2, 0.7, 0.2, 1] }}
            className="font-display mt-5 text-[38px] font-semibold leading-[1.02] text-text sm:text-[48px]">
            {headline}
          </motion.h2>

          <div className="mt-4 max-w-[52ch] text-[14px] leading-relaxed text-muted">
            {k ? <>
              {failedAsset
                ? <><Link href={`/lineage?asset=${failedAsset.id}`} className="font-mono text-text-2 underline decoration-critical/50 underline-offset-4 hover:text-critical">{failedAsset.id}</Link> failed its contract. The batch was <span className="text-text-2">held</span>, so downstream tables keep serving the last good data. </>
                : <>Every contract check on the latest batches passed and nothing is being held. </>}
              Business date <span className="text-text-2">{bizDate(overview!.business_date)}</span> · last cycle {ago(overview!.last_sync_at)}.
            </> : <Skeleton className="h-11 w-96" />}
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-2.5">
            {!health.data?.read_only && <AutopilotButton size="lg" label="Watch a recovery" variant="primary" />}
            {k && k.active_incidents > 0
              ? <ButtonLink href="/incidents" variant="secondary" size="lg">Triage incidents <ArrowRight className="h-4 w-4" /></ButtonLink>
              : <ButtonLink href="/chaos" variant="secondary" size="lg"><FlaskConical className="h-4 w-4" /> Inject a fault</ButtonLink>}
          </div>

          {nodes ? <LayerLedger nodes={nodes} /> : <Skeleton className="mt-8 h-[92px] rounded-xl" />}
        </div>

        <div className="relative mx-auto w-full max-w-[440px]">
          {nodes ? <OrbitMap nodes={nodes} /> : <Skeleton className="aspect-square w-full rounded-full" />}
        </div>
      </div>
    </section>
  );
}

const ORDER: HealthStatus[] = ["FAILED", "POTENTIALLY_IMPACTED", "UNKNOWN", "HEALTHY"];

/** Per-layer counts with a status chip for the worst asset in the layer (icon + label, never colour alone). */
function LayerLedger({ nodes }: { nodes: LineageNode[] }) {
  return (
    <div className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-6">
      {RINGS.map((r, i) => {
        const items = nodes.filter((n) => n.asset_type === r.type);
        const worst = [...items].sort((a, b) => ORDER.indexOf(a.health?.status ?? "UNKNOWN") - ORDER.indexOf(b.health?.status ?? "UNKNOWN"))[0];
        const st = worst?.health?.status ?? "HEALTHY";
        const m = HEALTH[st];
        const bad = items.filter((n) => n.health?.status !== "HEALTHY").length;
        return (
          <motion.div key={r.type} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i }}
            className="bg-surface/85 px-3 py-2.5">
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-faint">{r.label}</div>
            <div className="font-display mt-1 text-[22px] font-semibold leading-none tabular text-text">{items.length}</div>
            <div className="mt-1.5 inline-flex items-center gap-1 text-[10.5px]" style={{ color: toneVar[m.tone] }}>
              <m.icon className="h-3 w-3" />{bad ? `${bad} ${st === "FAILED" ? "failed" : "at risk"}` : "healthy"}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
