"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight, Ban, CheckCircle2, CircleDashed, Coins, Cpu, EyeOff, Fingerprint, Gauge, Info, Lock, Play, Power,
  Route, Scale, Server, ShieldAlert, ShieldCheck, SkipForward, TriangleAlert, XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState, type ReactNode } from "react";

import { CountUp } from "@/components/ui/count-up";
import {
  Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, Tip,
} from "@/components/ui/primitives";
import { toneVar, type Tone } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, cn, compact, ms, num, time } from "@/lib/format";
import type { AIDecision, AIOutcome, AIPolicy, AIStep, StepVerdict } from "@/lib/types";

// ------------------------------------------------------------------ vocabulary
const STEPS: { key: string; label: string; icon: typeof Power; what: string }[] = [
  { key: "enabled", label: "Enabled", icon: Power, what: "Configuration switch" },
  { key: "need", label: "Need gate", icon: Gauge, what: "Skip when rules are confident" },
  { key: "injection", label: "Injection", icon: ShieldAlert, what: "Screen untrusted evidence" },
  { key: "redaction", label: "Redaction", icon: EyeOff, what: "PII out, secrets deny" },
  { key: "budget", label: "Budget", icon: Coins, what: "Per call and per day" },
  { key: "routing", label: "Routing", icon: Route, what: "Tier · context · residency" },
  { key: "cache", label: "Cache", icon: Fingerprint, what: "Same request, same answer" },
  { key: "availability", label: "Available", icon: Server, what: "Served locally?" },
  { key: "call", label: "Model call", icon: Cpu, what: "Fixed temperature + seed" },
  { key: "grounding", label: "Grounding", icon: ShieldCheck, what: "Citations must exist" },
];
const STEP = Object.fromEntries(STEPS.map((s) => [s.key, s]));

const VERDICT: Record<StepVerdict, { tone: Tone; icon: typeof Power; label: string }> = {
  pass: { tone: "good", icon: CheckCircle2, label: "pass" },
  warn: { tone: "warning", icon: TriangleAlert, label: "warn" },
  skip: { tone: "accent", icon: SkipForward, label: "skip" },
  deny: { tone: "critical", icon: Ban, label: "deny" },
  fail: { tone: "critical", icon: XCircle, label: "fail" },
  info: { tone: "accent2", icon: Info, label: "info" },
};

const OUTCOME: Record<AIOutcome, { tone: "accent" | "accent2" | "good" | "serious" | "critical"; label: string; icon: typeof Power }> = {
  CALLED: { tone: "accent2", label: "Model called", icon: Cpu },
  CACHE_HIT: { tone: "accent", label: "Replayed", icon: Fingerprint },
  SKIPPED: { tone: "good", label: "Skipped", icon: SkipForward },
  DENIED: { tone: "serious", label: "Denied", icon: Ban },
  FAILED: { tone: "critical", label: "Failed", icon: XCircle },
};

const usd = (x: number) => (x === 0 ? "$0.00" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(2)}`);

function OutcomeBadge({ outcome }: { outcome: AIOutcome }) {
  const o = OUTCOME[outcome];
  return <Badge tone={o.tone}><o.icon className="h-3 w-3" />{o.label}</Badge>;
}

// ------------------------------------------------------------------ page
export default function GovernancePage() {
  return <Suspense fallback={<Skeleton className="h-[640px] rounded-xl" />}><Governance /></Suspense>;
}

function Governance() {
  const router = useRouter();
  const incident = useSearchParams().get("incident") ?? "";
  const setIncident = (v: string) => router.replace(v ? `/governance?incident=${v}` : "/governance", { scroll: false });

  const policy = useQuery({ queryKey: ["ai", "policy"], queryFn: api.aiPolicy });
  const ledger = useQuery({ queryKey: ["ai", "decisions", incident], refetchInterval: 15_000,
    queryFn: () => api.aiDecisions({ page_size: 200, incident_id: incident || undefined }) });
  const [selected, setSelected] = useState<string | null>(null);
  const decisions = useMemo(() => ledger.data?.items ?? [], [ledger.data]);
  const current = decisions.find((d) => d.id === selected) ?? decisions[0];

  return (
    <>
      <PageHeader eyebrow="AI Governance" title="Deterministic control around every model call"
        description="A versioned policy, not a model, decides whether a model is called, which one, and with what data."
        actions={policy.data && (
          <Tip content={<span className="font-mono">{policy.data.path} · sha256 {policy.data.sha256}</span>}>
            <span className="inline-flex items-center gap-2 rounded-lg border border-border-strong bg-surface-3/70 px-3 py-1.5 text-xs text-text-2">
              <Scale className="h-3.5 w-3.5 text-accent" /> {policy.data.name} v{policy.data.version}
              <span className="font-mono text-faint">{policy.data.sha256.slice(0, 10)}</span>
            </span>
          </Tip>
        )} />

      <GateChain decisions={decisions} loading={!ledger.data} />
      <SummaryStrip />

      <section className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader title="Decision ledger" icon={<Lock className="h-3.5 w-3.5 text-faint" />}
            description={incident ? <>Filtered to <span className="font-mono">{incident}</span> · <button className="cursor-pointer text-accent hover:underline" onClick={() => setIncident("")}>show all</button></> : "Every request the gateway evaluated, newest first"} />
          {ledger.isError ? <ErrorState error={ledger.error} retry={() => ledger.refetch()} />
            : !ledger.data ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" />)}</div>
            : decisions.length === 0 ? (
              <EmptyState icon={<Scale className="h-4.5 w-4.5" />} title="No decisions yet"
                description="Investigate an incident: the gateway records a decision whether or not a model is called."
                action={<Link href="/incidents" className="text-xs font-medium text-accent">Open incidents →</Link>} />
            ) : <Ledger decisions={decisions} current={current?.id} onSelect={setSelected} />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Decision trace" icon={<Route className="h-3.5 w-3.5 text-accent" />}
            description={current ? <>{current.id} · {current.incident_id ?? "no incident"} · {time(current.created_at)}</> : "Select a decision"} />
          <div className="px-5 pb-5">{current ? <Trace d={current} /> : <Skeleton className="h-64" />}</div>
        </Card>
      </section>

      <section className="mt-5 grid gap-5 xl:grid-cols-2">
        <PolicyCard policy={policy.data} />
        <DryRunCard />
      </section>
      <ModelRegistry policy={policy.data} />
    </>
  );
}

// ------------------------------------------------------------------ gate chain (hero)
function GateChain({ decisions, loading }: { decisions: AIDecision[]; loading: boolean }) {
  const stats = useMemo(() => {
    const m: Record<string, Record<string, number>> = {};
    for (const d of decisions) for (const s of d.steps) (m[s.step] ??= {})[s.verdict] = ((m[s.step] ?? {})[s.verdict] ?? 0) + 1;
    return m;
  }, [decisions]);
  const outcomes = useMemo(() => {
    const o: Record<string, number> = {};
    for (const d of decisions) o[d.outcome] = (o[d.outcome] ?? 0) + 1;
    return o;
  }, [decisions]);

  return (
    <Card className="relative overflow-hidden p-5">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 h-48 bg-[radial-gradient(ellipse_at_center,color-mix(in_oklab,var(--accent)_16%,transparent),transparent_70%)]" />
      <div className="relative mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-display text-[17px] font-semibold text-text">The gate chain</h2>
          <p className="text-xs text-muted">The first deny or skip stops the chain and the deterministic rule engine answers instead.</p>
        </div>
        <span className="text-[11px] text-faint">{loading ? "…" : `${decisions.length} decision${decisions.length === 1 ? "" : "s"} in view`}</span>
      </div>
      <ol className="relative grid grid-cols-2 gap-2 sm:grid-cols-5 xl:grid-cols-10">
        {STEPS.map((s, i) => {
          const v = stats[s.key] ?? {};
          const stopped = (v.deny ?? 0) + (v.skip ?? 0) + (v.fail ?? 0);
          const passed = (v.pass ?? 0) + (v.warn ?? 0) + (v.info ?? 0);
          const tone: Tone = stopped ? ((v.skip ?? 0) >= stopped ? "accent" : "critical") : passed ? "good" : "neutral";
          return (
            <li key={s.key} className="group relative">
              {i < STEPS.length - 1 && <span aria-hidden className="absolute top-[22px] left-[calc(50%_+_26px)] hidden h-px w-[calc(100%_-_44px)] bg-gradient-to-r from-border-strong via-[color-mix(in_oklab,var(--accent)_35%,transparent)] to-border-strong xl:block" />}
              <div className="flex flex-col items-center text-center">
                <span className="relative grid h-11 w-11 place-items-center rounded-xl border bg-surface-2 transition-transform group-hover:-translate-y-0.5"
                  style={{ borderColor: `color-mix(in oklab, ${toneVar[tone]} 45%, transparent)`, color: toneVar[tone],
                    boxShadow: stopped ? `0 0 24px -6px ${toneVar[tone]}` : undefined }}>
                  <s.icon className="h-4.5 w-4.5" />
                  <span className="absolute -top-1.5 -right-1.5 rounded-full border border-border bg-surface px-1 font-mono text-[9px] text-faint">{i + 1}</span>
                </span>
                <span className="mt-2 text-[12px] font-medium text-text">{s.label}</span>
                <span className="text-[10.5px] leading-tight text-faint">{s.what}</span>
                <span className="mt-1.5 flex gap-1.5 text-[10.5px] tabular">
                  <span className="text-good">{passed} passed</span>
                  {stopped > 0 && <span style={{ color: toneVar[tone] }}>{stopped} stopped</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="relative mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4 text-xs">
        <span className="text-faint">Outcomes</span>
        {(Object.keys(OUTCOME) as AIOutcome[]).map((o) => (
          <span key={o} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2/60 px-2 py-1">
            <OutcomeBadge outcome={o} /><span className="font-display text-[14px] font-semibold tabular text-text">{outcomes[o] ?? 0}</span>
          </span>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ summary
function SummaryStrip() {
  const q = useQuery({ queryKey: ["ai", "summary"], queryFn: api.aiSummary, refetchInterval: 15_000 });
  if (q.isError) return null;
  if (!q.data) return <Skeleton className="mt-5 h-[104px] rounded-2xl" />;
  const s = q.data;
  const avoided = s.decisions ? s.calls_avoided / s.decisions : 0;
  const budget = s.daily_token_budget ? s.tokens_today / s.daily_token_budget : 0;
  return (
    <Card className="mt-5 grid grid-cols-2 lg:grid-cols-5 [&>*]:border-border max-lg:[&>*:not(:last-child)]:border-b max-lg:[&>*:nth-child(even)]:border-l max-lg:[&>*:last-child]:col-span-2 lg:[&>*+*]:border-l">
      <Stat label="Model calls avoided" icon={<ShieldCheck className="h-3.5 w-3.5" />} tone="good"
        value={<CountUp value={s.calls_avoided} />} sub={`${Math.round(avoided * 100)}% of ${s.decisions} decisions · ${s.model_calls} called`} />
      <Stat label="Spend" icon={<Coins className="h-3.5 w-3.5" />}
        value={usd(s.spend_usd)} sub={s.reference_spend_usd > 0 ? `${usd(s.reference_spend_usd)} at the hosted reference price` : "local inference only"} />
      <Stat label="Values redacted" icon={<EyeOff className="h-3.5 w-3.5" />} tone={s.values_redacted ? "accent" : undefined}
        value={<CountUp value={s.values_redacted} />} sub="before any prompt left the process" />
      <Stat label="Injection flags" icon={<ShieldAlert className="h-3.5 w-3.5" />} tone={s.injection_flags ? "serious" : undefined}
        value={<CountUp value={s.injection_flags} />} sub="untrusted evidence routed to rules" />
      <div className="min-w-0 px-5 py-4">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-faint"><Gauge className="h-3.5 w-3.5" />Tokens today</div>
        <div className="mt-1.5 font-display text-[28px] font-semibold leading-none tabular text-text">{compact(s.tokens_today)}</div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3" role="meter" aria-valuenow={s.tokens_today} aria-valuemax={s.daily_token_budget} aria-label="Daily token budget used">
          <div className="h-full rounded-full" style={{ width: `${Math.min(100, budget * 100)}%`, background: budget > 0.8 ? "var(--critical)" : "var(--accent)" }} />
        </div>
        <div className="mt-1.5 truncate text-[11px] text-muted">of {compact(s.daily_token_budget)} daily budget · {s.cached_responses} cached</div>
      </div>
    </Card>
  );
}

function Stat({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub: ReactNode; tone?: Tone }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">
        <span style={tone ? { color: toneVar[tone] } : undefined}>{icon}</span>{label}
      </div>
      <div className="mt-1.5 font-display text-[28px] font-semibold leading-none tabular" style={{ color: tone ? toneVar[tone] : "var(--text)" }}>{value}</div>
      <div className="mt-1.5 truncate text-[11px] text-muted">{sub}</div>
    </div>
  );
}

// ------------------------------------------------------------------ ledger + trace
function Ledger({ decisions, current, onSelect }: { decisions: AIDecision[]; current?: string; onSelect: (id: string) => void }) {
  return (
    <div className="max-h-[560px] overflow-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="sticky top-0 z-10 bg-surface/95 backdrop-blur">
          <tr className="border-y border-border text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">When</th>
            <th className="px-3 py-2.5 font-medium">Incident</th>
            <th className="px-3 py-2.5 font-medium">Outcome</th>
            <th className="hidden px-3 py-2.5 font-medium md:table-cell">Model</th>
            <th className="hidden px-3 py-2.5 font-medium sm:table-cell">Tokens</th>
            <th className="hidden px-5 py-2.5 font-medium lg:table-cell">Fingerprint</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((d) => {
            const stop = d.steps.find((s) => s.verdict === "deny" || s.verdict === "skip" || s.verdict === "fail");
            return (
              <tr key={d.id} onClick={() => onSelect(d.id)} aria-selected={d.id === current}
                className={cn("cursor-pointer border-b border-border/70 transition-colors last:border-0 hover:bg-surface-2",
                  d.id === current && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]")}>
                <td className="whitespace-nowrap px-5 py-2.5 text-xs text-muted">{ago(d.created_at)}</td>
                <td className="px-3 py-2.5 font-mono text-xs text-text-2">{d.incident_id ?? "—"}</td>
                <td className="px-3 py-2.5">
                  <OutcomeBadge outcome={d.outcome} />
                  {stop && <div className="mt-0.5 text-[10.5px] text-faint">at {STEP[stop.step]?.label ?? stop.step}</div>}
                </td>
                <td className="hidden px-3 py-2.5 text-xs text-text-2 md:table-cell">{d.model_id ?? <span className="text-faint">none</span>}</td>
                <td className="hidden px-3 py-2.5 text-xs tabular text-muted sm:table-cell">{num(d.input_tokens + d.output_tokens)}</td>
                <td className="hidden px-5 py-2.5 font-mono text-[11px] text-faint lg:table-cell">{d.fingerprint?.slice(0, 12) ?? "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Trace({ d }: { d: AIDecision }) {
  const reached = new Set(d.steps.map((s) => s.step));
  let last = -1;
  STEPS.forEach((s, i) => { if (reached.has(s.key)) last = i; });
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <OutcomeBadge outcome={d.outcome} />
        <Badge tone={d.engine === "llm" ? "accent2" : "neutral"}>{d.engine === "llm" ? <Cpu className="h-3 w-3" /> : <CircleDashed className="h-3 w-3" />}Answer from {d.engine === "llm" ? "model" : "rules"}</Badge>
        {d.location && <Badge tone={d.location === "local" ? "good" : "warning"}><Server className="h-3 w-3" />{d.location}</Badge>}
        <span className="ml-auto text-[11px] text-faint">{ms(d.latency_ms)}</span>
      </div>
      <ol className="relative space-y-0">
        {STEPS.map((meta, i) => {
          const s: AIStep | undefined = d.steps.filter((x) => x.step === meta.key).at(-1);
          const all = d.steps.filter((x) => x.step === meta.key);
          if (!s && i > last) {
            return (
              <li key={meta.key} className="relative flex gap-3 pb-3 opacity-40">
                <span className="z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-dashed border-border-strong bg-surface text-faint"><meta.icon className="h-3 w-3" /></span>
                <span className="pt-0.5 text-[12px] text-faint">{meta.label} · not reached</span>
              </li>
            );
          }
          if (!s) return null;
          const v = VERDICT[s.verdict];
          return (
            <li key={meta.key} className="relative flex gap-3 pb-3">
              {i < STEPS.length - 1 && <span aria-hidden className="absolute top-6 bottom-0 left-3 w-px bg-border" />}
              <span className="z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full border bg-surface"
                style={{ borderColor: `color-mix(in oklab, ${toneVar[v.tone]} 50%, transparent)`, color: toneVar[v.tone] }}>
                <v.icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-text">
                  {meta.label}<span className="text-[10px] font-medium uppercase tracking-wider" style={{ color: toneVar[v.tone] }}>{v.label}</span>
                </div>
                {all.map((x, j) => <p key={j} className="mt-0.5 text-[12px] leading-relaxed text-muted">{x.detail}</p>)}
                {s.blocked && s.blocked.length > 0 && (
                  <p className="mt-1 flex items-start gap-1 text-[11px] text-warning"><Lock className="mt-0.5 h-3 w-3 shrink-0" />{s.blocked.join(" · ")}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-border bg-surface-2/60 p-3 text-[11.5px]">
        <dt className="text-faint">Tokens in / out</dt><dd className="text-right tabular text-text-2">{num(d.input_tokens)} / {num(d.output_tokens)}</dd>
        <dt className="text-faint">Cost</dt><dd className="text-right tabular text-text-2">{usd(d.cost_usd)}{d.reference_cost_usd > 0 && <span className="text-faint"> · hosted {usd(d.reference_cost_usd)}</span>}</dd>
        <dt className="text-faint">Fingerprint</dt><dd className="truncate text-right font-mono text-text-2" title={d.fingerprint ?? ""}>{d.fingerprint ? d.fingerprint.slice(0, 20) + "…" : "—"}</dd>
        <dt className="text-faint">Policy</dt><dd className="truncate text-right font-mono text-text-2" title={d.policy_sha256}>v{d.policy_version} · {d.policy_sha256.slice(0, 12)}</dd>
        {d.investigation_id && d.incident_id && <><dt className="text-faint">Investigation</dt><dd className="text-right"><Link className="text-accent hover:underline" href={`/incidents/${d.incident_id}`}>{d.incident_id} <ArrowRight className="inline h-3 w-3" /></Link></dd></>}
      </dl>
    </div>
  );
}

// ------------------------------------------------------------------ policy, dry run, registry
function PolicyCard({ policy: p }: { policy?: AIPolicy }) {
  const rows: [string, ReactNode][] = p ? [
    ["Model calls", p.llm_enabled ? <Badge tone="good">enabled</Badge> : <Badge tone="neutral">disabled by configuration</Badge>],
    ["Need gate", <>skip when rules confidence is <b className="text-text">{p.need.skip_when_rules_confidence.join(", ")}</b></>],
    ["Redaction", <>{p.redaction.detectors.join(", ")} · deny on <b className="text-critical">{p.redaction.deny_on.join(", ") || "nothing"}</b></>],
    ["Injection", <>{p.injection_patterns.length} patterns · on detect: <b className="text-text">{p.injection.on_detect.replace("_", " ")}</b></>],
    ["Residency", <>only <b className="text-text">{p.residency.allowed_locations.join(", ")}</b> inference</>],
    ["Budget", <>{num(p.budget.max_input_tokens_per_call)} in / {num(p.budget.max_output_tokens_per_call)} out per call · {compact(p.budget.daily_token_budget)} per day</>],
    ["Sampling", <>temperature {p.reproducibility.temperature} · seed {p.reproducibility.seed} · cache {p.reproducibility.cache_responses ? "on" : "off"}</>],
    ["Routing", <>{Object.entries(p.routing.min_tier_by_severity).map(([k, v]) => `${k.toLowerCase()} → ${v}`).join(" · ")} · otherwise {p.routing.tiers[0]}</>],
  ] : [];
  return (
    <Card>
      <CardHeader title="Policy" icon={<Scale className="h-3.5 w-3.5 text-accent" />}
        description={p ? <><span className="font-mono">{p.path}</span> · stamped on every decision</> : "Loading…"} />
      <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2.5 px-5 pb-5 text-[12.5px]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-faint">{k}</dt><dd className="min-w-0 text-text-2">{v}</dd></div>)}
        {!p && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="col-span-2 h-4" />)}
      </dl>
    </Card>
  );
}

function DryRunCard() {
  const incidents = useQuery({ queryKey: ["incidents", "dry-run-list"], queryFn: () => api.incidents({ page_size: 50 }) });
  const [id, setId] = useState("");
  const pick = id || incidents.data?.items[0]?.id || "";
  const run = useMutation({ mutationFn: (x: string) => api.aiDryRun(x) });
  return (
    <Card>
      <CardHeader title="Dry run" icon={<Play className="h-3.5 w-3.5 text-accent-2" />}
        description="Evaluate the policy for an incident. Nothing is called, cached or written." />
      <div className="px-5 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="dry-incident" className="sr-only">Incident</label>
          <select id="dry-incident" value={pick} onChange={(e) => { setId(e.target.value); run.reset(); }}
            className="h-8.5 min-w-0 flex-1 rounded-lg border border-border-strong bg-surface-2 px-2.5 text-[13px] text-text focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none">
            {incidents.data?.items.map((i) => <option key={i.id} value={i.id}>{i.id} · {i.title}</option>)}
          </select>
          <Button variant="primary" disabled={!pick} loading={run.isPending} onClick={() => run.mutate(pick)}>
            <Play className="h-3.5 w-3.5" /> Evaluate policy
          </Button>
        </div>
        {run.isError && <ErrorState error={run.error} className="py-6" />}
        {run.data && (
          <div className="mt-4 rounded-xl border border-border bg-surface-2/50 p-4">
            <p className="mb-3 text-[13px] text-text">
              {run.data.would_use_model
                ? <>A model <b>would</b> be used: <span className="font-mono">{run.data.decision.model_id}</span>{run.data.outcome === "CACHE_HIT" && " (replayed from cache, no call)"}.</>
                : <>No model would be called. The rule engine answers.</>}
            </p>
            <Trace d={run.data.decision} />
          </div>
        )}
        {!run.data && !run.isError && (
          <p className="mt-4 text-xs leading-relaxed text-muted">Shows which gate would stop the request, what would be redacted, which model routing would pick and the request fingerprint, using the incident&apos;s current evidence.</p>
        )}
      </div>
    </Card>
  );
}

function ModelRegistry({ policy: p }: { policy?: AIPolicy }) {
  return (
    <Card className="mt-5">
      <CardHeader title="Model registry" icon={<Server className="h-3.5 w-3.5 text-faint" />}
        description="Routing picks the cheapest allowed model whose tier and context window fit the request" />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead>
            <tr className="border-y border-border text-[11px] uppercase tracking-wider text-faint">
              <th className="px-5 py-2.5 font-medium">Model</th><th className="px-3 py-2.5 font-medium">Provider</th>
              <th className="px-3 py-2.5 font-medium">Location</th><th className="px-3 py-2.5 font-medium">Tier</th>
              <th className="px-3 py-2.5 font-medium">Context</th><th className="px-3 py-2.5 font-medium">Price / 1k (in · out)</th>
              <th className="px-5 py-2.5 font-medium">Policy</th>
            </tr>
          </thead>
          <tbody>
            {(p?.models ?? []).map((m) => (
              <tr key={m.id} className={cn("border-b border-border/70 last:border-0", !m.allowed && "opacity-75")}>
                <td className="px-5 py-3"><div className="font-mono text-xs text-text">{m.id}</div><div className="text-[11px] text-faint">{m.model}</div></td>
                <td className="px-3 py-3 text-xs text-text-2">{m.provider}</td>
                <td className="px-3 py-3"><Badge tone={m.location === "local" ? "good" : "warning"}>{m.location}</Badge></td>
                <td className="px-3 py-3 text-xs text-text-2">{m.tier}</td>
                <td className="px-3 py-3 text-xs tabular text-muted">{compact(m.context_tokens)}</td>
                <td className="px-3 py-3 text-xs tabular text-muted">{m.usd_per_1k_input === 0 && m.usd_per_1k_output === 0 ? "free (local)" : `$${m.usd_per_1k_input} · $${m.usd_per_1k_output}`}</td>
                <td className="px-5 py-3">
                  <Tip content={m.verdict}><span>{m.allowed ? <Badge tone="good"><CheckCircle2 className="h-3 w-3" />Allowed</Badge> : <Badge tone="critical"><Lock className="h-3 w-3" />Blocked</Badge>}</span></Tip>
                </td>
              </tr>
            ))}
            {!p && <tr><td colSpan={7} className="p-5"><Skeleton className="h-16" /></td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
