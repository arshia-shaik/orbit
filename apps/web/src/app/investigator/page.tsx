"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  ArrowUpRight, Bot, CheckCircle2, Cpu, Database, FileSearch, Fingerprint, Lock, Scale, ShieldCheck, Sparkles, XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { InvestigationPanel } from "@/components/incidents/investigation-panel";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { IncidentStatusBadge, SeverityBadge } from "@/components/ui/status";
import { ApiError, api } from "@/lib/api";
import { ago, cn } from "@/lib/format";

const STAGES = [
  { icon: Database, title: "Collect evidence", body: "Failed checks, schema diff, sanitised sample records, run logs, run history, check trend, lineage impact." },
  { icon: Scale, title: "Deterministic rules", body: "Category-specific diagnostic rules always run — they are the fallback and the cross-check." },
  { icon: FileSearch, title: "Structured context", body: "Evidence is wrapped in an <untrusted_evidence> block; dataset text is treated as data, never instructions." },
  { icon: Sparkles, title: "Local LLM (optional)", body: "Ollama with a JSON-schema constrained response, temperature 0. No paid APIs, no data leaves the machine." },
  { icon: Fingerprint, title: "Grounding check", body: "Every cited evidence ID and asset must exist, and the category must match the detector — or the output is rejected." },
  { icon: Lock, title: "Allow-listed action", body: "The model can only explain. Remediation templates are chosen deterministically and need human approval." },
];

export default function InvestigatorPage() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const incidents = useQuery({ queryKey: ["incidents", "investigator"], queryFn: () => api.incidents({ page_size: 25 }) });
  const [picked, setSel] = useState<string | null>(null);
  const sel = picked ?? incidents.data?.items[0]?.id ?? null;
  const router = useRouter();
  const detail = useQuery({ queryKey: ["incident", sel], queryFn: () => api.incident(sel!), enabled: !!sel });
  const investigate = useMutation({
    mutationFn: (id: string) => api.investigate(id),
    onSuccess: (r) => toast.success(`Diagnosis by ${r.investigation.engine === "llm" ? `LLM (${r.investigation.model})` : "deterministic rules"}`),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : String(e)),
    onSettled: () => qc.invalidateQueries(),
  });
  const llm = health.data?.llm;

  return (
    <>
      <PageHeader eyebrow="AI Investigator" title="Evidence-grounded incident analysis"
        description="ORBIT never lets a model invent evidence, metrics or outcomes. When no local model is available, diagnoses come from deterministic rules — and are labelled that way." />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="overflow-hidden">
          <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
            {STAGES.map((st, i) => (
              <motion.div key={st.title} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                className="bg-surface p-4">
                <div className="flex items-center gap-2">
                  <span className="grid h-7 w-7 place-items-center rounded-lg border border-border bg-surface-2 text-accent-2"><st.icon className="h-3.5 w-3.5" /></span>
                  <span className="font-mono text-[10.5px] text-faint">0{i + 1}</span>
                  <span className="text-[13px] font-semibold text-text">{st.title}</span>
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">{st.body}</p>
              </motion.div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Model runtime" icon={llm?.available ? <Bot className="h-3.5 w-3.5 text-accent-2" /> : <Cpu className="h-3.5 w-3.5 text-faint" />} />
          <div className="space-y-3 border-t border-border px-5 py-4 text-[13px]">
            {!llm ? <Skeleton className="h-20" /> : (
              <>
                <div className="flex items-center gap-2">
                  {llm.available ? <CheckCircle2 className="h-4 w-4 text-good" /> : <XCircle className="h-4 w-4 text-muted" />}
                  <span className="text-text">{llm.available ? "Ollama available" : "Ollama not available"}</span>
                </div>
                <div className="text-xs text-muted">Model <span className="font-mono text-text-2">{llm.model}</span> · {settings.data?.llm.url}</div>
                <div className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
                  {llm.available ? "Investigations will request a structured diagnosis from the local model, then validate and ground it."
                    : <>Running in <b className="text-text-2">rules-based mode</b>: {llm.detail}. To enable: install Ollama, then <code className="font-mono text-text-2">ollama pull {llm.model}</code>.</>}
                </div>
              </>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardHeader title="Incidents" description="Select one to view or run its investigation" />
          <ul className="max-h-[640px] divide-y divide-border/70 overflow-y-auto border-t border-border">
            {incidents.isError && <ErrorState error={incidents.error} />}
            {incidents.data?.items.length === 0 && <EmptyState title="No incidents" description="Run a Chaos Lab scenario first." />}
            {incidents.data?.items.map((i) => (
              <li key={i.id}>
                <button onClick={() => setSel(i.id)} className={cn("w-full px-5 py-3 text-left hover:bg-surface-2 cursor-pointer", sel === i.id && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]")}>
                  <div className="flex items-center gap-2"><span className="font-mono text-xs text-text">{i.id}</span><SeverityBadge severity={i.severity} /><span className="ml-auto text-[10.5px] text-faint">{ago(i.detected_at)}</span></div>
                  <div className="mt-1 truncate text-[12px] text-text-2">{i.title}</div>
                  <IncidentStatusBadge status={i.status} className="mt-1.5" />
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          {!sel ? <EmptyState title="Select an incident" /> : detail.isError ? <ErrorState error={detail.error} /> : !detail.data ? <div className="p-5"><Skeleton className="h-96" /></div> : (
            <>
              <CardHeader title={<span>{detail.data.incident.id} · {detail.data.incident.title}</span>}
                description={`${detail.data.evidence.length} evidence items · ${detail.data.investigations.length} investigation run(s)`}
                action={
                  <div className="flex gap-2">
                    {detail.data.allowed_actions.includes("investigate") && (
                      <Button variant="primary" size="sm" loading={investigate.isPending} onClick={() => investigate.mutate(detail.data!.incident.id)}>
                        <Bot className="h-3.5 w-3.5" />{detail.data.investigations.length ? "Re-run" : "Investigate"}
                      </Button>
                    )}
                    <Link href={`/incidents/${detail.data.incident.id}`} className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs text-accent hover:bg-surface-3">Workbench <ArrowUpRight className="h-3.5 w-3.5" /></Link>
                  </div>
                } />
              <div className="border-t border-border px-5 py-4">
                {detail.data.investigations[0] ? (
                  <InvestigationPanel inv={detail.data.investigations[0]}
                    onCite={(l) => router.push(`/incidents/${detail.data!.incident.id}#evidence-${l}`)} />
                ) : (
                  <EmptyState icon={<Bot className="h-4.5 w-4.5" />} title="Not investigated yet"
                    description="Run the investigation to collect context evidence and produce a cited diagnosis." />
                )}
                {detail.data.investigations.length > 1 && (
                  <div className="mt-5 border-t border-border pt-4">
                    <div className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-faint">Investigation history</div>
                    <ul className="space-y-1.5 text-xs">
                      {detail.data.investigations.map((v) => (
                        <li key={v.id} className="flex items-center gap-2 text-muted">
                          <Badge tone={v.engine === "llm" ? "accent2" : "neutral"}>{v.engine}</Badge>
                          <span className="font-mono">{v.id}</span>
                          {v.grounding.valid ? <ShieldCheck className="h-3.5 w-3.5 text-good" /> : <XCircle className="h-3.5 w-3.5 text-critical" />}
                          <span className="ml-auto">{ago(v.created_at)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
