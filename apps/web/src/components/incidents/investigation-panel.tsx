"use client";

import { Bot, Cpu, Info, ShieldCheck, ShieldX } from "lucide-react";

import { cn, ms, time } from "@/lib/format";
import type { Investigation } from "@/lib/types";

import { Badge, Tip } from "../ui/primitives";

/** Honest provenance label: LLM output is only shown as LLM output when it passed grounding. */
export function EngineBadge({ inv }: { inv: Investigation }) {
  return inv.engine === "llm" ? (
    <Badge tone="accent2"><Bot className="h-3 w-3" /> LLM · {inv.model}</Badge>
  ) : (
    <Badge tone="neutral"><Cpu className="h-3 w-3" /> Rules-based (deterministic)</Badge>
  );
}

export function InvestigationPanel({ inv, onCite }: { inv: Investigation; onCite: (label: string) => void }) {
  const r = inv.result;
  const conf = { high: "good", medium: "warning", low: "critical" } as const;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <EngineBadge inv={inv} />
        <Tip content={inv.grounding.valid ? "Every cited evidence ID and impacted asset exists in this incident's evidence set" : "Grounding failed"}>
          <span>
            <Badge tone={inv.grounding.valid ? "good" : "critical"}>
              {inv.grounding.valid ? <ShieldCheck className="h-3 w-3" /> : <ShieldX className="h-3 w-3" />}
              {inv.grounding.valid ? "Grounded" : "Ungrounded"} · {inv.grounding.cited_evidence.length} citations
            </Badge>
          </span>
        </Tip>
        <Tip content={r.confidence_rationale}>
          <span><Badge tone={conf[r.confidence]}>Confidence: {r.confidence}</Badge></span>
        </Tip>
        {!r.evidence_sufficient && <Badge tone="warning">Evidence insufficient</Badge>}
        <span className="ml-auto text-[11px] text-faint">{inv.initiated_by} · {time(inv.created_at)} · {ms(inv.latency_ms)}</span>
      </div>

      {inv.engine === "rules" && inv.fallback_reason && (
        <div className="flex gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[11.5px] text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" />
          <span>No language model was used. {inv.fallback_reason}. This diagnosis was produced by ORBIT&apos;s deterministic rule engine from the evidence below.</span>
        </div>
      )}

      <div>
        <Label>Summary</Label>
        <p className="text-[14px] font-medium leading-relaxed text-text">{r.summary}</p>
      </div>
      <div>
        <Label>Likely root cause</Label>
        <p className="text-[13px] leading-relaxed text-text-2">{r.root_cause}</p>
      </div>
      <div>
        <Label>Supporting evidence</Label>
        <div className="flex flex-wrap gap-1.5">
          {r.supporting_evidence.map((e) => (
            <button key={e} onClick={() => onCite(e)}
              className="rounded-md border border-accent-2/30 bg-accent-2/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-2 hover:bg-accent-2/20 cursor-pointer">
              {e}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label>Suggested remediation</Label>
          <p className="text-[12.5px] leading-relaxed text-text-2">{r.suggested_remediation}</p>
        </div>
        <div>
          <Label>Potential risks</Label>
          <ul className="space-y-1">
            {r.risks.length === 0 && <li className="text-xs text-faint">None identified</li>}
            {r.risks.map((x) => <li key={x} className="flex gap-2 text-[12.5px] text-text-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warning" />{x}</li>)}
          </ul>
        </div>
      </div>
      {r.additional_information_needed.length > 0 && (
        <div>
          <Label>Additional information needed</Label>
          <ul className="space-y-1">
            {r.additional_information_needed.map((x) => <li key={x} className="flex gap-2 text-[12.5px] text-text-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent-2" />{x}</li>)}
          </ul>
        </div>
      )}
      <p className={cn("text-[10.5px] text-faint")}>
        Confidence is a qualitative label, not a calibrated probability. Model output can only explain — remediation templates are chosen by a deterministic allow-list.
      </p>
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <div className="mb-1.5 text-[10.5px] font-medium uppercase tracking-wider text-faint">{children}</div>
);
