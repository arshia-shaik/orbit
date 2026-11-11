"use client";

import { ArrowRight, CheckCircle2, CircleDot, FlaskConical, Lock, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";

import { cn, num, time, titleCase } from "@/lib/format";
import type { Plan } from "@/lib/types";

import { Badge, Mono } from "../ui/primitives";
import { RecordsTable } from "./evidence";

const TEMPLATE_LABEL: Record<Plan["template"], string> = {
  QUARANTINE_INVALID: "Quarantine invalid records",
  DEDUPLICATE: "Deterministic deduplication",
  SAFE_TYPE_CAST: "Safe type conversion",
  REPLAY_BATCH: "Idempotent batch replay",
};

const PLAN_TONE: Record<string, "neutral" | "accent2" | "good" | "critical" | "warning" | "accent"> = {
  PROPOSED: "accent2", VALIDATING: "accent2", VALIDATED: "good", VALIDATION_FAILED: "critical", APPROVED: "warning",
  REJECTED: "critical", EXECUTING: "accent", SUCCEEDED: "good", FAILED: "critical", SUPERSEDED: "neutral",
};

export function RemediationPanel({ plan }: { plan: Plan }) {
  const v = plan.validation;
  const acct = v.accounting as Record<string, number | boolean> | undefined;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="accent">{TEMPLATE_LABEL[plan.template]}</Badge>
        <Badge tone={PLAN_TONE[plan.status] ?? "neutral"}>{titleCase(plan.status)}</Badge>
        <span className="ml-auto font-mono text-[11px] text-faint">{plan.id}</span>
      </div>
      <div>
        <p className="text-[14px] font-medium text-text">{plan.title}</p>
        <p className="mt-1 text-[12.5px] leading-relaxed text-text-2">{plan.rationale}</p>
      </div>

      {plan.status === "PROPOSED" && (
        <Callout icon={<FlaskConical className="h-3.5 w-3.5" />}>
          Next: <b className="text-text">Validate</b> runs this template on an isolated copy under <Mono>remediation/{plan.id}</Mono> and re-executes every contract check. Production (clean) data is untouched.
        </Callout>
      )}

      {v.error && (
        <Callout tone="critical" icon={<XCircle className="h-3.5 w-3.5" />}>Validation failed — execution blocked. {v.error}</Callout>
      )}

      {v.before && v.after && (
        <div>
          <div className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-faint">Isolated validation · before → after</div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
            <CheckBox title="Held batch (before)" s={v.before} />
            <div className="grid place-items-center text-faint"><ArrowRight className="h-4 w-4" /></div>
            <CheckBox title="Candidate (after)" s={v.after} />
          </div>
        </div>
      )}

      {acct && (
        <div>
          <div className="mb-2 flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-faint">
            Row accounting
            {acct.balanced ? <Badge tone="good"><CheckCircle2 className="h-3 w-3" />balances — no silent loss</Badge> : <Badge tone="critical">does not balance</Badge>}
          </div>
          <Accounting acct={acct} />
        </div>
      )}

      {!!v.quarantine_preview?.length && (
        <div>
          <div className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-faint">Quarantine preview</div>
          <RecordsTable rows={v.quarantine_preview} />
        </div>
      )}

      {plan.decided_by && (
        <div className="text-xs text-muted">
          {plan.status === "REJECTED" ? "Rejected" : "Approved"} by <span className="font-medium text-text-2">{plan.decided_by}</span> at {time(plan.decided_at)}
          {plan.decision_comment && <> — “{plan.decision_comment}”</>}
        </div>
      )}

      {plan.execution && <ExecutionView plan={plan} />}
    </div>
  );
}

function CheckBox({ title, s }: { title: string; s: NonNullable<Plan["validation"]["before"]> }) {
  const ok = s.blocking_failures.length === 0;
  return (
    <div className={cn("rounded-lg border p-3", ok ? "border-good/30 bg-good/[0.05]" : "border-critical/30 bg-critical/[0.05]")}>
      <div className="text-[11px] text-muted">{title}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        {ok ? <CheckCircle2 className="h-4 w-4 self-center text-good" /> : <XCircle className="h-4 w-4 self-center text-critical" />}
        <span className="text-lg font-semibold tabular text-text">{s.checks_run - s.blocking_failures.length}/{s.checks_run}</span>
        <span className="text-xs text-muted">checks pass</span>
      </div>
      {s.rows != null && <div className="mt-0.5 text-[11px] text-faint">{num(s.rows)} rows</div>}
      {s.blocking_failures.map((f) => <div key={f} className="mt-1 truncate font-mono text-[10.5px] text-critical">✕ {f}</div>)}
    </div>
  );
}

function Accounting({ acct }: { acct: Record<string, number | boolean> }) {
  const parts = [
    { k: "kept_rows", label: "Published", color: "var(--good)" },
    { k: "quarantined_rows", label: "Quarantined", color: "var(--warning)" },
    { k: "collapsed_exact_duplicates", label: "Exact duplicates collapsed", color: "var(--series-1)" },
    { k: "dropped_already_published", label: "Already published", color: "var(--series-3)" },
  ].filter((p) => typeof acct[p.k] === "number" && (acct[p.k] as number) > 0);
  const total = Number(acct.input_rows) || 1;
  return (
    <div>
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-full">
        {parts.map((p) => <div key={p.k} style={{ flexGrow: acct[p.k] as number, background: p.color }} />)}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
        <div className="col-span-2 flex justify-between text-muted"><span>Input rows</span><span className="font-medium tabular text-text">{num(Number(acct.input_rows))}</span></div>
        {parts.map((p) => (
          <div key={p.k} className="flex items-center gap-1.5 text-muted">
            <span className="h-2 w-2 rounded-[3px]" style={{ background: p.color }} />{p.label}
            <span className="ml-auto font-medium tabular text-text">{num(acct[p.k] as number)}</span>
            <span className="w-11 text-right text-[10.5px] tabular text-faint">{(((acct[p.k] as number) / total) * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExecutionView({ plan }: { plan: Plan }) {
  const ex = plan.execution!;
  const ok = ex.status === "SUCCEEDED";
  return (
    <div className="rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs">
        <span className="font-medium text-text">Execution</span>
        <Mono className="text-[11px]">{ex.id}</Mono>
        <Badge tone={ok ? "good" : ex.status === "RUNNING" ? "accent" : "critical"}>
          {ex.status === "ROLLED_BACK" && <RotateCcw className="h-3 w-3" />}{titleCase(ex.status)}
        </Badge>
        <span className="ml-auto flex items-center gap-1 text-[10.5px] text-faint"><Lock className="h-3 w-3" />idempotency key <Mono className="text-[10.5px]">{ex.idempotency_key}</Mono></span>
      </div>
      <ol className="space-y-0 px-3 py-2">
        {ex.steps.map((s, i) => (
          <li key={i} className="relative flex gap-3 pb-2.5 last:pb-0">
            <span className="mt-0.5">{s.step === "rolled_back" ? <RotateCcw className="h-3.5 w-3.5 text-critical" /> : s.step === "verified" ? <CheckCircle2 className="h-3.5 w-3.5 text-good" /> : <CircleDot className="h-3.5 w-3.5 text-accent" />}</span>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-text"><span className="font-mono text-[11px] text-muted">{s.step}</span> · {s.detail}</div>
            </div>
            <span className="text-[10.5px] text-faint">{time(s.at)}</span>
          </li>
        ))}
      </ol>
      {ex.verification?.downstream_runs && (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
          <span className="text-[11px] text-muted">Downstream replay:</span>
          {ex.verification.downstream_runs.map((r) => (
            <Link key={r.id} href={`/runs/${r.id}`}><Badge tone={r.status === "SUCCESS" ? "good" : "critical"}>{r.pipeline_id}</Badge></Link>
          ))}
        </div>
      )}
      {ex.error_message && <div className="border-t border-border px-3 py-2 text-xs text-critical">{ex.error_message}</div>}
    </div>
  );
}

function Callout({ children, icon, tone = "neutral" }: { children: React.ReactNode; icon: React.ReactNode; tone?: "neutral" | "critical" }) {
  return (
    <div className={cn("flex gap-2 rounded-lg border px-3 py-2 text-[12px] leading-relaxed",
      tone === "critical" ? "border-critical/30 bg-critical/[0.06] text-text-2" : "border-border bg-surface-2 text-muted")}>
      <span className={cn("mt-0.5", tone === "critical" ? "text-critical" : "text-accent-2")}>{icon}</span>
      <span>{children}</span>
    </div>
  );
}
