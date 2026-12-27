"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight, Bot, CheckCircle2, Cpu, Database, Fingerprint, Lock, Scale, ShieldCheck, Sparkles, XCircle,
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
  { icon: Database, title: "Gather the facts", body: "Failed checks, sample rows, logs and run history" },
  { icon: Scale, title: "Rules diagnose", body: "Always runs, needs no AI" },
  { icon: Sparkles, title: "AI, only if needed", body: "Through the AI gateway, on this computer" },
  { icon: Fingerprint, title: "Check the citations", body: "Made-up evidence gets the answer thrown out" },
  { icon: Lock, title: "Suggest a safe fix", body: "Picked by rules, run only after approval" },
];

export default function InvestigatorPage() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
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
      <PageHeader eyebrow="AI Investigator" title="Why did it break?"
        description="Every diagnosis is built from recorded evidence and points to it, so you can check it yourself." />

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[14px] font-semibold text-text">How a diagnosis is made</h2>
          {!llm ? <Skeleton className="h-6 w-56" /> : (
            <span className="inline-flex items-center gap-2 text-[12.5px] text-muted">
              {llm.available ? <CheckCircle2 className="h-4 w-4 text-good" /> : <Cpu className="h-4 w-4 text-faint" />}
              {llm.available ? <>AI model <span className="font-mono text-text-2">{llm.model}</span> is running</>
                : <>No AI model installed, so the rules answer. <Link href="/governance" className="text-accent hover:underline">Why?</Link></>}
            </span>
          )}
        </div>
        <ol className="mt-4 grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {STAGES.map((st, i) => (
            <li key={st.title} className="relative flex gap-3 rounded-xl border border-border bg-surface-2 p-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><st.icon className="h-4 w-4" /></span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-text">{i + 1}. {st.title}</span>
                <span className="block text-[12px] leading-snug text-muted">{st.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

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
