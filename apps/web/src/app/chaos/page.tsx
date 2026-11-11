"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  ArrowUpRight, CalendarX2, CheckCircle2, Copy, FileType2, Loader2, Play, RotateCcw, ShieldCheck, Unlink, XCircle,
  Zap, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Mono, PageHeader, Segmented, Skeleton } from "@/components/ui/primitives";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { IncidentStatusBadge, SeverityBadge, categoryLabel } from "@/components/ui/status";
import { ApiError, api } from "@/lib/api";
import { ago, bizDate, cn, ms, time, titleCase } from "@/lib/format";
import type { Scenario, SimulationDetail } from "@/lib/types";

const ICONS: Record<string, LucideIcon> = {
  healthy: ShieldCheck, schema_drift: FileType2, duplicate_orders: Copy, null_explosion: Zap,
  missing_batch: CalendarX2, broken_foreign_keys: Unlink,
};

const STEPS = [
  { action: "simulation.requested", label: "Requested" },
  { action: "simulation.started", label: "Business date advanced" },
  { action: "simulation.generated", label: "Upstream batches generated" },
  { action: "simulation.fault_injected", label: "Fault injected" },
  { action: "simulation.delivered", label: "Delivered to landing zone" },
  { action: "simulation.cycle_started", label: "Ingest → audit → publish → transform" },
  { action: "simulation.completed", label: "Detection complete" },
];

export default function ChaosLab() {
  const qc = useQueryClient();
  const scenarios = useQuery({ queryKey: ["scenarios"], queryFn: api.scenarios, staleTime: Infinity });
  const history = useQuery({ queryKey: ["simulations"], queryFn: () => api.simulations(8) });
  const [scenario, setScenario] = useState("schema_drift");
  const [intensity, setIntensity] = useState("medium");
  const [seed, setSeed] = useState(42);
  const [picked, setActive] = useState<string | null>(null);
  const active = picked ?? history.data?.items[0]?.id ?? null; // default to the latest run, derived not synced

  const sim = useQuery({
    queryKey: ["simulation", active], queryFn: () => api.simulation(active!), enabled: !!active,
    refetchInterval: (q) => (q.state.data && ["COMPLETED", "FAILED"].includes(q.state.data.simulation.status) ? false : 600),
  });

  const start = useMutation({
    mutationFn: () => api.simulate(scenario, intensity, seed),
    onSuccess: (s) => { setActive(s.id); qc.invalidateQueries({ queryKey: ["simulations"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : String(e)),
  });
  const running = !!sim.data && !["COMPLETED", "FAILED"].includes(sim.data.simulation.status);
  const selected = scenarios.data?.find((s) => s.key === scenario);

  return (
    <>
      <PageHeader eyebrow="Chaos Lab" title="Controlled fault injection"
        description="Each run advances the sandbox by one business day, generates that day's upstream batches from a fixed seed, injects exactly one fault and runs a real platform cycle. Detection, incidents and lineage impact come from the production code path — the lab never writes incidents itself."
        actions={
          <>
            <Badge tone="warning" className="px-2 py-1">Sandbox only · baseline is immutable</Badge>
            <PromptDialog title="Reset demo environment" label="Type RESET to confirm" confirm="Reset sandbox" danger minLength={5}
              description="Verifies the canonical baseline hashes, rebuilds the sandbox from it, clears operational history and replays 14 days of healthy runs. Takes ~10–15 seconds."
              onSubmit={async (t) => {
                if (t !== "RESET") { toast.error("Type RESET to confirm"); throw new Error("not confirmed"); }
                const id = toast.loading("Resetting sandbox and replaying history…");
                try {
                  const r = await api.reset();
                  toast.success(`Sandbox restored · business date ${bizDate(r.business_date)}`, { id });
                  setActive(null);
                  qc.invalidateQueries();
                } catch (e) { toast.error(e instanceof ApiError ? e.message : String(e), { id }); throw e; }
              }}
              trigger={<Button variant="secondary"><RotateCcw className="h-3.5 w-3.5" />Reset demo</Button>} />
          </>
        } />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="1 · Choose a failure scenario" />
            <div className="grid gap-2.5 border-t border-border p-4 sm:grid-cols-2">
              {scenarios.isError && <ErrorState error={scenarios.error} className="sm:col-span-2" />}
              {!scenarios.data ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)
                : scenarios.data.map((s) => <ScenarioCard key={s.key} s={s} on={s.key === scenario} onClick={() => setScenario(s.key)} />)}
            </div>
          </Card>
          <Card>
            <CardHeader title="2 · Configure" />
            <div className="space-y-4 border-t border-border p-5">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">Intensity</div>
                  <Segmented value={intensity} onChange={setIntensity} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />
                </div>
                <div>
                  <label htmlFor="seed" className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-faint">Random seed</label>
                  <input id="seed" type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))}
                    className="h-8 w-28 rounded-lg border border-border-strong bg-surface-2 px-2.5 font-mono text-[13px] text-text outline-none focus:border-accent" />
                </div>
                <Button variant="primary" size="lg" className="ml-auto" loading={start.isPending || running} disabled={!selected}
                  onClick={() => start.mutate()}>
                  {!(start.isPending || running) && <Play className="h-4 w-4" />}{running ? "Simulation running…" : "Run simulation"}
                </Button>
              </div>
              {selected && (
                <div className="rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 text-[12.5px] text-text-2">
                  <span className="text-muted">At {intensity}:</span> {selected.intensity_help[intensity]}
                  {selected.expected_category && <span className="text-muted"> · expected detector: <span className="text-text-2">{categoryLabel(selected.expected_category)}</span></span>}
                </div>
              )}
            </div>
          </Card>
        </div>

        <Card className="flex min-h-[520px] flex-col">
          <CardHeader title="3 · Live execution" description={sim.data ? `${titleCase(sim.data.simulation.scenario)} · ${sim.data.simulation.intensity} · seed ${sim.data.simulation.seed}` : "Run a scenario to watch it propagate"} />
          <div className="flex-1 border-t border-border">
            {!active ? <EmptyState title="No simulation yet" description="Pick a scenario and run it. Progress and the resulting incident will appear here in real time." />
              : sim.isError ? <ErrorState error={sim.error} />
              : !sim.data ? <div className="p-5"><Skeleton className="h-64" /></div>
              : <LiveRun d={sim.data} />}
          </div>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Recent simulations" />
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full min-w-[760px] text-[13px]">
            <tbody>
              {(history.data?.items ?? []).map((s) => (
                <tr key={s.id} onClick={() => setActive(s.id)} className={cn("cursor-pointer border-b border-border/70 last:border-0 hover:bg-surface-2", s.id === active && "bg-surface-2")}>
                  <td className="px-5 py-2.5 font-mono text-xs text-text-2">{s.id}</td>
                  <td className="px-3 py-2.5 text-text">{titleCase(s.scenario)}</td>
                  <td className="px-3 py-2.5 text-xs text-muted">{s.intensity} · seed {s.seed}</td>
                  <td className="px-3 py-2.5 text-xs text-muted">business date {bizDate(s.business_date)}</td>
                  <td className="px-3 py-2.5 text-xs">{s.status === "COMPLETED" ? <span className="text-text-2">{s.result.incident_ids?.length ? `${s.result.incident_ids.length} incident(s)` : "no incident"}</span> : <Badge tone={s.status === "FAILED" ? "critical" : "accent"}>{s.status.toLowerCase()}</Badge>}</td>
                  <td className="px-5 py-2.5 text-right text-xs text-faint">{ago(s.created_at)}</td>
                </tr>
              ))}
              {history.data?.items.length === 0 && <tr><td className="px-5 py-6 text-center text-xs text-muted">No simulations yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function ScenarioCard({ s, on, onClick }: { s: Scenario; on: boolean; onClick: () => void }) {
  const Icon = ICONS[s.key] ?? Zap;
  return (
    <button onClick={onClick} aria-pressed={on}
      className={cn("group relative rounded-xl border p-3.5 text-left transition-all cursor-pointer",
        on ? "border-accent bg-accent/[0.06] shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_14%,transparent)]" : "border-border bg-surface-2 hover:border-border-strong")}>
      <div className="flex items-center gap-2.5">
        <span className={cn("grid h-8 w-8 place-items-center rounded-lg border", on ? "border-accent/40 bg-accent/15 text-accent" : "border-border bg-surface text-text-2")}>
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <div className="text-[13px] font-semibold text-text">{s.title}</div>
          <div className="font-mono text-[10.5px] text-faint">target: {s.target}</div>
        </div>
      </div>
      <p className="mt-2.5 text-[12px] leading-relaxed text-muted">{s.description}</p>
    </button>
  );
}

function LiveRun({ d }: { d: SimulationDetail }) {
  const s = d.simulation;
  const done = new Set(d.events.map((e) => e.action));
  const steps = STEPS.filter((st) => st.action !== "simulation.fault_injected" || s.scenario !== "healthy");
  const failed = s.status === "FAILED";
  const latency = d.incidents.map((i) => i.detection_latency_ms).filter((x): x is number => x != null);
  return (
    <div className="space-y-5 p-5">
      <ol className="space-y-0">
        {steps.map((st, i) => {
          const ev = d.events.find((e) => e.action === st.action);
          const isDone = done.has(st.action);
          const isNext = !isDone && !failed && steps.slice(0, i).every((x) => done.has(x.action));
          return (
            <motion.li key={st.action} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}
              className="relative flex gap-3 pb-3 last:pb-0">
              {i < steps.length - 1 && <span className={cn("absolute left-[9px] top-5 h-[calc(100%-12px)] w-px", isDone ? "bg-accent/40" : "bg-border-strong")} />}
              <span className="relative z-10 mt-0.5">
                {isDone ? <CheckCircle2 className="h-[19px] w-[19px] text-accent" />
                  : isNext ? <Loader2 className="h-[19px] w-[19px] animate-spin text-accent-2" />
                  : failed ? <XCircle className="h-[19px] w-[19px] text-critical" />
                  : <span className="block h-[19px] w-[19px] rounded-full border border-border-strong bg-surface-2" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cn("text-[13px]", isDone ? "text-text" : "text-muted")}>{st.label}</div>
                {ev && <div className="mt-0.5 text-[11.5px] text-muted">{ev.message}</div>}
              </div>
              {ev && <span className="text-[10.5px] tabular text-faint">{time(ev.ts)}</span>}
            </motion.li>
          );
        })}
      </ol>

      {failed && <div className="rounded-lg border border-critical/30 bg-critical/[0.06] px-3 py-2 text-xs text-critical">Simulation failed: {s.error_message}</div>}

      {s.status === "COMPLETED" && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl border border-border bg-surface-2 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
            <span>Business date <span className="text-text">{bizDate(s.business_date)}</span></span>
            <span>Pipeline runs <span className="text-text">{s.result.runs?.length ?? 0}</span> · failed <span className={s.result.failed_runs ? "text-critical" : "text-text"}>{s.result.failed_runs ?? 0}</span></span>
            {latency.length > 0 && <span>Detection latency <span className="text-text">{ms(Math.max(...latency))}</span></span>}
          </div>
          {d.incidents.length === 0 ? (
            <div className="flex items-center gap-2 text-[13px] text-good"><ShieldCheck className="h-4 w-4" /> Every blocking check passed — batch published, no incident.</div>
          ) : d.incidents.map((i) => (
            <Link key={i.id} href={`/incidents/${i.id}`}
              className="group flex items-center gap-3 rounded-lg border border-border bg-surface px-3.5 py-3 transition-colors hover:border-accent">
              <span className="font-mono text-xs text-muted">{i.id}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-text">{i.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5"><SeverityBadge severity={i.severity} /><IncidentStatusBadge status={i.status} /><span className="text-[11px] text-muted">{i.impacted_count} downstream assets at risk</span></div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-accent">Investigate <ArrowUpRight className="h-3.5 w-3.5" /></span>
            </Link>
          ))}
          {Object.keys(s.injection).length > 0 && s.scenario !== "healthy" && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-muted hover:text-text">Injection details (deterministic)</summary>
              <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                {Object.entries(s.injection).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 border-b border-border/50 py-1"><span className="text-faint">{k}</span><Mono className="truncate text-[11px]">{Array.isArray(v) ? v.join(", ") : String(v)}</Mono></div>
                ))}
              </div>
            </details>
          )}
        </motion.div>
      )}
    </div>
  );
}
