"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Bot, CheckCheck, ExternalLink, FlaskConical, GitBranch, Play, Scale, ShieldCheck, ThumbsDown, ThumbsUp, Wrench,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { EvidenceCard } from "@/components/incidents/evidence";
import { InvestigationPanel } from "@/components/incidents/investigation-panel";
import { Lifecycle } from "@/components/incidents/lifecycle";
import { RemediationPanel } from "@/components/incidents/remediation-panel";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, KeyValue, Mono, Skeleton } from "@/components/ui/primitives";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { IncidentStatusBadge, SeverityBadge, categoryLabel } from "@/components/ui/status";
import { ApiError, api } from "@/lib/api";
import { ago, bizDate, cn, dateTime, ms, num, time, titleCase } from "@/lib/format";
import type { IncidentDetail } from "@/lib/types";

export default function IncidentWorkbench() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["incident", id], queryFn: () => api.incident(id) });
  const [cited, setCited] = useState<string | null>(null);

  if (q.isError) return <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>;
  if (!q.data) return (
    <div className="space-y-4">
      <Skeleton className="h-24 rounded-xl" />
      <div className="grid gap-4 xl:grid-cols-3"><Skeleton className="h-[520px] rounded-xl xl:col-span-2" /><Skeleton className="h-[520px] rounded-xl" /></div>
    </div>
  );
  const d = q.data;
  const inc = d.incident;
  const inv = d.investigations[0];
  const plan = d.plans.find((p) => p.status !== "SUPERSEDED") ?? d.plans[0];

  const cite = (label: string) => {
    setCited(label);
    document.getElementById(`evidence-${label}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setCited(null), 2200);
  };

  return (
    <div className="space-y-5">
      <div>
        <Link href="/incidents" className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Incidents</Link>
        <div className="glass relative flex flex-wrap items-start justify-between gap-4 overflow-hidden rounded-3xl border p-6 shadow-card">
          <div className="pointer-events-none absolute -left-24 -top-32 h-72 w-72 rounded-full opacity-25 blur-[80px]" aria-hidden
            style={{ background: inc.status === "RESOLVED" ? "var(--good)" : inc.severity === "CRITICAL" ? "var(--critical)" : inc.severity === "HIGH" ? "var(--serious)" : "var(--warning)" }} />
          <div className="pointer-events-none absolute inset-0 hero-grid" aria-hidden />
          <div className="relative min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[13px] text-muted">{inc.id}</span>
              <SeverityBadge severity={inc.severity} />
              <IncidentStatusBadge status={inc.status} />
              <Badge>{categoryLabel(inc.category)}</Badge>
              {inc.simulation_id && <Badge tone="accent2"><FlaskConical className="h-3 w-3" />Chaos Lab · simulated</Badge>}
            </div>
            <h1 className="font-display mt-3 text-[28px] font-semibold leading-tight text-text sm:text-[32px]">{inc.title}</h1>
            <p className="mt-2 text-[13px] text-muted">
              Detected {ago(inc.detected_at)} in <Link className="font-mono text-text-2 hover:text-accent" href={`/runs/${inc.run_id}`}>{inc.run_id}</Link>
              {" "}· batch <span className="font-mono text-text-2">{inc.batch_id ?? "—"}</span> · business date {bizDate(inc.business_date)}
              {" "}· detection latency <span className="text-text-2">{ms(inc.detection_latency_ms)}</span>
            </p>
          </div>
          <div className="relative"><ActionBar d={d} planId={plan?.id} /></div>
          <div className="relative w-full border-t border-border pt-5"><Lifecycle status={inc.status} timeline={d.timeline} /></div>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          <Card id="investigation" className="scroll-mt-4">
            <CardHeader title="AI investigation" icon={<Bot className="h-3.5 w-3.5 text-accent-2" />}
              description="Evidence → deterministic rules → AI gateway policy → optional local LLM → grounding check"
              action={inv ? <Link href={`/governance?incident=${inc.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"><Scale className="h-3.5 w-3.5" /> Gateway trace</Link> : undefined} />
            <div className="border-t border-border px-5 py-4">
              {inv ? <InvestigationPanel inv={inv} onCite={cite} /> : (
                <EmptyState icon={<Bot className="h-4.5 w-4.5" />} title="Not investigated yet"
                  description="Investigation collects run logs, run history, check trends and remediation feasibility, then produces an evidence-cited diagnosis."
                  action={d.allowed_actions.includes("investigate") ? <InvestigateButton id={inc.id} /> : undefined} />
              )}
            </div>
          </Card>

          <Card id="remediation" className="scroll-mt-4">
            <CardHeader title="Remediation" icon={<Wrench className="h-3.5 w-3.5 text-accent" />}
              description="Allow-listed templates · isolated validation · human approval · verified execution" />
            <div className="border-t border-border px-5 py-4">
              {plan ? <RemediationPanel plan={plan} /> : (
                <EmptyState icon={<Wrench className="h-4.5 w-4.5" />}
                  title={inc.status === "MANUAL_REVIEW" ? "No safe automated remediation" : "No plan yet"}
                  description={inc.status === "MANUAL_REVIEW"
                    ? "The deterministic recommender found no template that can repair this safely. ORBIT does not guess — a human must decide (see the feasibility evidence)."
                    : "A plan is proposed by the investigation step when a safe template applies."} />
              )}
            </div>
          </Card>

          <div>
            <div className="mb-3 flex items-baseline gap-2">
              <h2 className="text-[15px] font-semibold text-text">Evidence</h2>
              <span className="text-xs text-muted">{d.evidence.length} items · IDs are what the investigator must cite</span>
            </div>
            <div className="space-y-3">
              {d.evidence.map((ev) => <EvidenceCard key={ev.id} ev={ev} highlighted={cited === ev.label} />)}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Downstream impact" icon={<GitBranch className="h-3.5 w-3.5 text-warning" />}
              description={`${d.impact.downstream?.length ?? 0} assets potentially impacted`}
              action={<Link href={`/lineage?asset=${inc.asset_id}`} className="inline-flex items-center gap-1 text-xs text-accent">Graph <ExternalLink className="h-3 w-3" /></Link>} />
            <div className="space-y-1.5 border-t border-border px-5 py-3">
              {(d.impact.downstream ?? []).map((x) => (
                <Link key={x.asset_id} href={`/lineage?asset=${x.asset_id}`} className="flex items-center gap-2 text-xs hover:text-accent">
                  <span className="flex gap-0.5">{Array.from({ length: x.distance }).map((_, i) => <span key={i} className="h-1.5 w-1.5 rounded-full bg-warning/60" />)}</span>
                  <span className="font-mono text-text-2">{x.asset_id}</span>
                  <span className="ml-auto text-[10.5px] text-faint">{titleCase(x.asset_type)}</span>
                </Link>
              ))}
            </div>
            {!!d.impact.severity_rationale?.length && (
              <div className="border-t border-border px-5 py-3">
                <div className="mb-1.5 text-[10.5px] font-medium uppercase tracking-wider text-faint">Why {inc.severity.toLowerCase()}</div>
                <ul className="space-y-1 text-[11.5px] text-text-2">{d.impact.severity_rationale.map((r) => <li key={r}>· {r}</li>)}</ul>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Details" />
            <div className="border-t border-border px-5 py-3">
              <KeyValue items={[
                ["Asset", <Link key="a" href={`/lineage?asset=${inc.asset_id}`} className="font-mono text-xs text-accent hover:underline">{inc.asset_id}</Link>],
                ["Pipeline", <Link key="p" href={`/pipelines/${inc.pipeline_id}`} className="font-mono text-xs text-accent hover:underline">{inc.pipeline_id}</Link>],
                ["Check", <Mono key="c" className="text-[11px]">{inc.check_id ?? "—"}</Mono>],
                ["Detected", dateTime(inc.detected_at)],
                ["Resolved", inc.resolved_at ? dateTime(inc.resolved_at) : "—"],
                ["Occurrences", num(inc.occurrence_count)],
                ["Run rows", d.run ? `${num(d.run.input_rows)} in · ${num(d.run.rejected_rows)} failing` : "—"],
              ]} />
              {inc.resolution_note && <p className="mt-3 rounded-lg border border-good/25 bg-good/[0.06] px-3 py-2 text-xs text-text-2">{inc.resolution_note}</p>}
            </div>
          </Card>

          <Card>
            <CardHeader title="Audit timeline" description="Every state change, who or what made it" />
            <ol className="relative border-t border-border px-5 py-4">
              <span className="absolute bottom-4 left-[27px] top-4 w-px bg-border-strong" aria-hidden />
              {d.timeline.map((e) => (
                <li key={e.id} className="relative flex gap-3 pb-3.5 last:pb-0">
                  <span className={cn("relative z-10 mt-1 h-[9px] w-[9px] shrink-0 rounded-full border-2 border-surface",
                    e.action === "incident.detected" ? "bg-critical" : e.payload?.to === "RESOLVED" ? "bg-good"
                      : e.actor.startsWith("user:") ? "bg-warning" : e.actor.startsWith("ai:") ? "bg-accent-2" : "bg-accent")} />
                  <div className="min-w-0">
                    <div className="text-[12px] leading-snug text-text">{e.message}</div>
                    <div className="mt-0.5 text-[10.5px] text-faint"><span className="font-mono">{e.action}</span> · {e.actor} · {time(e.ts)}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Actions are rendered from the server-computed `allowed_actions`; the backend enforces them again. */
function ActionBar({ d, planId }: { d: IncidentDetail; planId?: string }) {
  const qc = useQueryClient();
  const id = d.incident.id;
  const allowed = new Set(d.allowed_actions);
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSettled: () => qc.invalidateQueries(),
    onError: (e) => toast.error(e instanceof ApiError ? `${e.code}: ${e.message}` : String(e)),
  });
  const act = (label: string, fn: () => Promise<unknown>) => run.mutateAsync(fn).then(() => toast.success(label));

  const buttons: ReactNode[] = [];
  if (allowed.has("investigate")) buttons.push(
    <Button key="inv" variant={d.investigations.length ? "secondary" : "primary"} loading={run.isPending}
      onClick={() => act("Investigation complete", () => api.investigate(id))}><Bot className="h-3.5 w-3.5" />{d.investigations.length ? "Re-investigate" : "Investigate"}</Button>);
  if (allowed.has("validate") && planId) buttons.push(
    <Button key="val" variant="primary" loading={run.isPending}
      onClick={() => act("Validation finished", () => api.validatePlan(planId))}><FlaskConical className="h-3.5 w-3.5" />Validate in isolation</Button>);
  if (allowed.has("approve") && planId) buttons.push(
    <PromptDialog key="app" title="Approve remediation" label="Approval comment (optional)" required={false} confirm="Approve"
      description="Approval is recorded with your identity in the audit trail. The server re-checks that the held batch and the validated candidate are byte-identical to what was validated."
      onSubmit={(t) => act("Remediation approved", () => api.approvePlan(planId, t || undefined))}
      trigger={<Button variant="primary"><ThumbsUp className="h-3.5 w-3.5" />Approve</Button>} />);
  if (allowed.has("reject") && planId) buttons.push(
    <PromptDialog key="rej" title="Reject remediation" label="Reason" confirm="Reject" danger minLength={3}
      description="The incident moves to manual review. The plan cannot be executed afterwards."
      onSubmit={(t) => act("Remediation rejected", () => api.rejectPlan(planId, t))}
      trigger={<Button variant="danger"><ThumbsDown className="h-3.5 w-3.5" />Reject</Button>} />);
  if (allowed.has("execute") && planId) buttons.push(
    <Button key="exe" variant="primary" loading={run.isPending}
      onClick={() => act("Remediation executed", () => api.executePlan(planId))}><Play className="h-3.5 w-3.5" />Execute &amp; verify</Button>);
  if (allowed.has("resolve")) buttons.push(
    <PromptDialog key="res" title="Resolve manually" label="Resolution note" confirm="Resolve" minLength={5}
      description="Use when the issue was handled outside ORBIT (e.g. the source owner confirmed and re-exported). Held data stays held."
      onSubmit={(t) => act("Incident resolved", () => api.resolve(id, t))}
      trigger={<Button variant="secondary"><CheckCheck className="h-3.5 w-3.5" />Resolve manually</Button>} />);

  if (!buttons.length) {
    return d.incident.status === "RESOLVED"
      ? <Badge tone="good" className="px-2.5 py-1.5 text-xs"><ShieldCheck className="h-3.5 w-3.5" />Resolved {time(d.incident.resolved_at)}</Badge>
      : null;
  }
  return <div className="flex flex-wrap items-center gap-2">{buttons}</div>;
}

function InvestigateButton({ id }: { id: string }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.investigate(id),
    onSuccess: () => toast.success("Investigation complete"),
    onSettled: () => qc.invalidateQueries(),
    onError: (e) => toast.error(e instanceof ApiError ? `${e.code}: ${e.message}` : String(e)),
  });
  return <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}><Bot className="h-3.5 w-3.5" />Run investigation</Button>;
}
