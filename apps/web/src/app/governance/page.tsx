"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight, Ban, Bot, CheckCircle2, CircleDashed, Coins, Cpu, EyeOff, Gauge, HelpCircle, Info, Lock, Play, Scale,
  ShieldCheck, SkipForward, TriangleAlert, XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState, type ReactNode } from "react";

import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { toneVar, type Tone } from "@/components/ui/status";
import { api } from "@/lib/api";
import { ago, cn, compact, num } from "@/lib/format";
import type { AIDecision, AIPolicy, AIStep, StepVerdict } from "@/lib/types";

// ------------------------------------------------------------------ the four questions
// The gateway runs ten technical steps; people think in four questions. Each step belongs to one.
const QUESTIONS = [
  { key: "need", n: 1, icon: HelpCircle, title: "Is AI needed?", steps: ["enabled", "need"],
    body: "The rule engine always answers first. If it is already confident, AI is skipped: no cost, no risk." },
  { key: "safe", n: 2, icon: EyeOff, title: "Is the data safe to send?", steps: ["injection", "redaction"],
    body: "Emails, phone numbers and card numbers are removed. Text that looks like a password or a trick (\u201cignore your instructions\u201d) blocks the request." },
  { key: "allowed", n: 3, icon: Lock, title: "Is it allowed and affordable?", steps: ["budget", "routing", "availability"],
    body: "Only AI models running on this computer are allowed, within a daily budget. The cheapest model that can do the job is picked." },
  { key: "trust", n: 4, icon: ShieldCheck, title: "Can we trust the answer?", steps: ["cache", "call", "grounding"],
    body: "The same question always gets the same answer. An answer that cites evidence which doesn't exist is thrown away." },
] as const;

const STEP_NAME: Record<string, string> = {
  enabled: "AI switched on?", need: "Rules already confident?", injection: "Suspicious text in the data?",
  redaction: "Private values removed", budget: "Within budget?", routing: "Model chosen", cache: "Asked before?",
  availability: "Model running?", call: "AI answered", grounding: "Answer cites real evidence?",
};

/** One sentence for why a decision ended the way it did, keyed by where the chain stopped. */
function why(d: AIDecision): string {
  if (d.outcome === "CALLED") return d.engine === "llm" ? "AI answered and the answer passed every check." : "AI answered, but the answer failed a check, so the rules were used.";
  if (d.outcome === "CACHE_HIT") return "The same question was asked before, so the saved answer was reused (no cost).";
  const stop = d.steps.find((s) => s.verdict === "deny" || s.verdict === "skip" || s.verdict === "fail");
  switch (stop?.step) {
    case "enabled": return "AI is switched off in the settings.";
    case "need": return "The rules were already confident, so AI wasn't needed.";
    case "injection": return "The data contained text that looks like an attempt to trick the AI, so AI was kept out.";
    case "redaction": return "The data contained a password or key, which is never sent to any AI.";
    case "budget": return "The AI budget would have been exceeded.";
    case "routing": return "No allowed model could take this request.";
    case "availability": return "No AI model is running on this computer, so the rules answered.";
    case "call": return "The AI's answer was not in the required format, so it was discarded.";
    case "grounding": return "The AI cited evidence that doesn't exist, so its answer was discarded.";
    default: return "Answered by the rules.";
  }
}

const VERDICT: Record<StepVerdict, { tone: Tone; icon: typeof Ban; label: string }> = {
  pass: { tone: "good", icon: CheckCircle2, label: "OK" },
  warn: { tone: "warning", icon: TriangleAlert, label: "Note" },
  skip: { tone: "accent", icon: SkipForward, label: "Skipped AI" },
  deny: { tone: "critical", icon: Ban, label: "Blocked" },
  fail: { tone: "critical", icon: XCircle, label: "Failed" },
  info: { tone: "accent2", icon: Info, label: "Info" },
};

const DETECTOR_NAME: Record<string, string> = {
  email: "email addresses", phone: "phone numbers", payment_card: "card numbers", ipv4: "IP addresses", secret: "passwords and keys",
};

const usd = (x: number) => (x === 0 ? "$0.00" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(2)}`);

function Answered({ d }: { d: AIDecision }) {
  return d.engine === "llm"
    ? <Badge tone="accent2"><Bot className="h-3 w-3" />AI model</Badge>
    : <Badge tone="neutral"><Cpu className="h-3 w-3" />Rules</Badge>;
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
      <PageHeader eyebrow="AI Governance" title="How ORBIT decides when to use AI"
        description="AI is never trusted by default. Before an AI model sees any data, four checks run, and every decision is written down." />

      <Totals />
      <FourQuestions decisions={decisions} loading={!ledger.data} />

      <section className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader title="Decision log"
            description={incident ? <>Showing <span className="font-mono">{incident}</span> only · <button className="cursor-pointer text-accent hover:underline" onClick={() => setIncident("")}>show all</button></>
              : "Every time AI could have been used, and what happened. Click a row for details."} />
          {ledger.isError ? <ErrorState error={ledger.error} retry={() => ledger.refetch()} />
            : !ledger.data ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
            : decisions.length === 0 ? (
              <EmptyState icon={<Scale className="h-4.5 w-4.5" />} title="No decisions yet"
                description="Investigate a problem and a decision is recorded here, whether or not AI is used."
                action={<Link href="/incidents" className="text-xs font-medium text-accent">Open incidents →</Link>} />
            ) : <Log decisions={decisions} current={current?.id} onSelect={setSelected} />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Decision details" description={current ? <>{current.incident_id ?? "No incident"} · {ago(current.created_at)}</> : "Select a decision"} />
          <div className="px-5 pb-5">{current ? <Details d={current} /> : <Skeleton className="h-64" />}</div>
        </Card>
      </section>

      <section className="mt-5 grid gap-5 xl:grid-cols-2">
        <Rules policy={policy.data} />
        <TryIt />
      </section>
    </>
  );
}

// ------------------------------------------------------------------ totals
function Totals() {
  const q = useQuery({ queryKey: ["ai", "summary"], queryFn: api.aiSummary, refetchInterval: 15_000 });
  if (q.isError) return null;
  if (!q.data) return <Skeleton className="h-[96px] rounded-2xl" />;
  const s = q.data;
  const noAi = s.decisions - s.model_calls - s.by_outcome.CACHE_HIT;
  const items: [string, ReactNode, string][] = [
    ["Decisions recorded", num(s.decisions), "every one is in the log below"],
    ["Answered without AI", num(noAi), s.decisions ? `${Math.round((noAi / s.decisions) * 100)}% of decisions` : "nothing yet"],
    ["Spent on AI", usd(s.spend_usd), s.reference_spend_usd > 0 ? `${usd(s.reference_spend_usd)} with a paid cloud model` : "AI runs on this computer"],
    ["Private values removed", num(s.values_redacted), "before anything was sent"],
  ];
  return (
    <Card className="grid grid-cols-2 lg:grid-cols-4 [&>*]:border-border max-lg:[&>*:nth-child(n+3)]:border-t max-lg:[&>*:nth-child(even)]:border-l lg:[&>*+*]:border-l">
      {items.map(([label, value, sub]) => (
        <div key={label} className="px-5 py-4">
          <div className="text-[12px] text-muted">{label}</div>
          <div className="font-display mt-1 text-[28px] font-semibold leading-none tabular text-text">{value}</div>
          <div className="mt-1.5 text-[11.5px] text-faint">{sub}</div>
        </div>
      ))}
    </Card>
  );
}

// ------------------------------------------------------------------ the four questions
function FourQuestions({ decisions, loading }: { decisions: AIDecision[]; loading: boolean }) {
  const stoppedAt = (steps: readonly string[]) => decisions.filter((d) => {
    const stop = d.steps.find((s) => s.verdict === "deny" || s.verdict === "skip" || s.verdict === "fail");
    return stop && steps.includes(stop.step);
  }).length;
  const reached = (steps: readonly string[]) => decisions.filter((d) => d.steps.some((s) => steps.includes(s.step))).length;

  return (
    <section className="mt-6" aria-labelledby="questions-title">
      <h2 id="questions-title" className="font-display text-[19px] font-semibold text-text">The four questions</h2>
      <p className="mt-0.5 text-[13px] text-muted">Asked in order. The first &ldquo;no&rdquo; stops the request and the rule engine answers instead.</p>
      <ol className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {QUESTIONS.map((q, i) => {
          const stopped = stoppedAt(q.steps);
          const seen = reached(q.steps);
          return (
            <li key={q.key} className="relative">
              {i < QUESTIONS.length - 1 && <ArrowRight aria-hidden className="absolute top-1/2 -right-3 z-10 hidden h-4 w-4 -translate-y-1/2 text-faint xl:block" />}
              <Card className="flex h-full flex-col p-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/10 text-accent"><q.icon className="h-4 w-4" /></span>
                  <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-faint">Question {q.n}</span>
                </div>
                <h3 className="mt-3 text-[15px] font-semibold text-text">{q.title}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{q.body}</p>
                <div className="mt-auto pt-4 text-[12px]">
                  {loading ? <Skeleton className="h-4 w-32" /> : seen === 0 ? <span className="text-faint">Not reached yet</span> : (
                    <span className="text-text-2">
                      <span className="font-semibold tabular text-text">{seen - stopped}</span> passed
                      {stopped > 0 && <> · <span className="font-semibold tabular" style={{ color: toneVar[q.key === "need" ? "accent" : "serious"] }}>{stopped}</span> {q.key === "need" ? "didn't need AI" : "stopped here"}</>}
                    </span>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ------------------------------------------------------------------ log + details
function Log({ decisions, current, onSelect }: { decisions: AIDecision[]; current?: string; onSelect: (id: string) => void }) {
  return (
    <div className="max-h-[520px] overflow-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-y border-border text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">When</th>
            <th className="px-3 py-2.5 font-medium">Problem</th>
            <th className="whitespace-nowrap px-3 py-2.5 font-medium">Answered by</th>
            <th className="px-5 py-2.5 font-medium">Why</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((d) => (
            <tr key={d.id} onClick={() => onSelect(d.id)} aria-selected={d.id === current}
              className={cn("cursor-pointer border-b border-border/70 align-top transition-colors last:border-0 hover:bg-surface-2",
                d.id === current && "bg-accent/[0.06] shadow-[inset_2px_0_0_var(--accent)]")}>
              <td className="whitespace-nowrap px-5 py-3 text-xs text-muted">{ago(d.created_at)}</td>
              <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-text-2">{d.incident_id ?? "—"}</td>
              <td className="px-3 py-3"><Answered d={d} /></td>
              <td className="px-5 py-3 text-[12.5px] leading-snug text-text-2">{why(d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Details({ d }: { d: AIDecision }) {
  const byStep = new Map<string, AIStep[]>();
  d.steps.forEach((s) => byStep.set(s.step, [...(byStep.get(s.step) ?? []), s]));
  return (
    <div>
      <div className="rounded-xl border border-border bg-surface-2 p-3">
        <div className="flex items-center gap-2"><Answered d={d} />{d.location && <Badge tone={d.location === "local" ? "good" : "warning"}>{d.location === "local" ? "On this computer" : "Cloud"}</Badge>}</div>
        <p className="mt-2 text-[13.5px] leading-snug text-text">{why(d)}</p>
      </div>

      <ol className="mt-4 space-y-4">
        {QUESTIONS.map((q) => {
          const steps = q.steps.filter((k) => byStep.has(k));
          return (
            <li key={q.key}>
              <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-faint">{q.n}. {q.title}</div>
              {steps.length === 0 ? <p className="mt-1 flex items-center gap-1.5 text-[12px] text-faint"><CircleDashed className="h-3.5 w-3.5" />Not reached</p> : (
                <ul className="mt-1.5 space-y-1.5">
                  {steps.map((k) => {
                    const s = byStep.get(k)!.at(-1)!;
                    const v = VERDICT[s.verdict];
                    return (
                      <li key={k} className="flex gap-2">
                        <v.icon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: toneVar[v.tone] }} />
                        <div className="min-w-0 text-[12.5px]">
                          <span className="font-medium text-text">{STEP_NAME[k] ?? k}</span>
                          <span className="ml-1.5 text-[11px]" style={{ color: toneVar[v.tone] }}>{v.label}</span>
                          <p className="text-muted">{s.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border pt-3 text-[12px]">
        <dt className="text-faint">Cost</dt><dd className="text-right tabular text-text-2">{usd(d.cost_usd)}{d.reference_cost_usd > 0 && <span className="text-faint"> (cloud: {usd(d.reference_cost_usd)})</span>}</dd>
        <dt className="text-faint">Size</dt><dd className="text-right tabular text-text-2">{d.input_tokens ? `${num(d.input_tokens + d.output_tokens)} tokens` : "—"}</dd>
        <dt className="text-faint">Request ID</dt><dd className="truncate text-right font-mono text-text-2" title={d.fingerprint ?? "No request was built"}>{d.fingerprint ? d.fingerprint.slice(0, 16) : "—"}</dd>
        <dt className="text-faint">Rules version</dt><dd className="text-right font-mono text-text-2" title={d.policy_sha256}>v{d.policy_version}</dd>
      </dl>
      {d.incident_id && <Link className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline" href={`/incidents/${d.incident_id}`}>Open {d.incident_id} <ArrowRight className="h-3 w-3" /></Link>}
    </div>
  );
}

// ------------------------------------------------------------------ rules + try it
function Rules({ policy: p }: { policy?: AIPolicy }) {
  const allowed = p?.models.filter((m) => m.allowed) ?? [];
  const blocked = p?.models.filter((m) => !m.allowed) ?? [];
  const rows: [typeof Ban, string, ReactNode][] = p ? [
    [Gauge, "AI is used only when", <>the rule engine is not already <b className="text-text">{p.need.skip_when_rules_confidence.join(" or ")}</b> confidence</>],
    [EyeOff, "Always removed", <>{p.redaction.detectors.map((d) => DETECTOR_NAME[d] ?? d).join(", ")}</>],
    [Ban, "Always blocked", <>passwords and keys, and text that tries to give the AI instructions</>],
    [Lock, "AI may run", <>{p.residency.allowed_locations.includes("remote") ? "on this computer or in the cloud" : "only on this computer"}</>],
    [Coins, "Budget", <>{compact(p.budget.daily_token_budget)} tokens a day, {num(p.budget.max_input_tokens_per_call)} per request</>],
    [ShieldCheck, "Repeatable", <>fixed settings (temperature {p.reproducibility.temperature}, seed {p.reproducibility.seed}), and answers are saved and reused</>],
  ] : [];
  return (
    <Card>
      <CardHeader title="The rules" description={p ? <>Written in <span className="font-mono">{p.path}</span> · version {p.version}. Change the file to change the behaviour.</> : "Loading…"} />
      <ul className="space-y-2.5 px-5 pb-4 text-[13px]">
        {rows.map(([Icon, k, v]) => (
          <li key={k} className="flex gap-2.5"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-faint" /><span><span className="text-muted">{k}: </span><span className="text-text-2">{v}</span></span></li>
        ))}
        {!p && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-4" />)}
      </ul>
      {p && (
        <div className="border-t border-border px-5 py-4">
          <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-faint">Models</div>
          <ul className="mt-2 space-y-1.5 text-[12.5px]">
            {[...allowed, ...blocked].map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                {m.allowed ? <Badge tone="good"><CheckCircle2 className="h-3 w-3" />Allowed</Badge> : <Badge tone="critical"><Lock className="h-3 w-3" />Blocked</Badge>}
                <span className="font-mono text-text-2">{m.model}</span>
                <span className="text-faint">{m.location === "local" ? "· on this computer, free" : "· cloud, paid: data would leave this computer"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function TryIt() {
  const incidents = useQuery({ queryKey: ["incidents", "dry-run-list"], queryFn: () => api.incidents({ page_size: 50 }) });
  const [id, setId] = useState("");
  const pick = id || incidents.data?.items[0]?.id || "";
  const run = useMutation({ mutationFn: (x: string) => api.aiDryRun(x) });
  return (
    <Card>
      <CardHeader title="Try it" description="Pick a problem and see what ORBIT would decide. Nothing is sent to AI and nothing is saved." />
      <div className="px-5 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="dry-incident" className="sr-only">Problem</label>
          <select id="dry-incident" value={pick} onChange={(e) => { setId(e.target.value); run.reset(); }}
            className="h-8.5 min-w-0 flex-1 rounded-lg border border-border-strong bg-surface px-2.5 text-[13px] text-text focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none">
            {incidents.data?.items.map((i) => <option key={i.id} value={i.id}>{i.id} · {i.title}</option>)}
          </select>
          <Button variant="primary" disabled={!pick} loading={run.isPending} onClick={() => run.mutate(pick)}>
            <Play className="h-3.5 w-3.5" /> Check this problem
          </Button>
        </div>
        {run.isError && <ErrorState error={run.error} className="py-6" />}
        {run.data ? (
          <div className="mt-4">
            <p className="mb-3 text-[13.5px] font-medium text-text">
              {run.data.would_use_model ? <>AI would be used ({run.data.decision.model_name}).</> : <>No AI would be used. The rules would answer.</>}
            </p>
            <Details d={run.data.decision} />
          </div>
        ) : !run.isError && (
          <p className="mt-4 text-[12.5px] leading-relaxed text-muted">Shows which of the four questions would stop the request, what would be removed and which model would be chosen.</p>
        )}
      </div>
    </Card>
  );
}
