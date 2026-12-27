"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FlaskConical, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { IncidentTable } from "@/components/incidents/incident-table";
import { PostureStrip } from "@/components/incidents/posture-strip";
import { Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Segmented, Skeleton } from "@/components/ui/primitives";
import { SEVERITY, toneVar } from "@/components/ui/status";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import type { Severity } from "@/lib/types";

const PAGE = 15;
type Scope = "open" | "resolved" | "all";

export default function IncidentsPage() {
  const [scope, setScope] = useState<Scope>("open");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [page, setPage] = useState(1);
  const params = {
    open: scope === "open" ? true : undefined,
    status: scope === "resolved" ? "RESOLVED" : undefined,
    severity: severity || undefined,
    page, page_size: PAGE,
  };
  const q = useQuery({ queryKey: ["incidents", params], queryFn: () => api.incidents(params), placeholderData: keepPreviousData });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / PAGE)) : 1;

  return (
    <>
      <PageHeader eyebrow="Incident Center" title="Incidents"
        description="Every incident is opened by a failed blocking contract check on a real pipeline run. Lifecycle transitions are validated server-side — safety gates cannot be skipped from the UI."
        actions={<ButtonLink href="/chaos" variant="secondary"><FlaskConical className="h-3.5 w-3.5" /> Inject a failure</ButtonLink>} />
      <PostureStrip />
      <Card>
        <div className="flex flex-wrap items-center gap-3 px-5 py-3">
          <Segmented<Scope> value={scope} onChange={(v) => { setScope(v); setPage(1); }}
            options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }, { value: "all", label: "All" }]} />
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(SEVERITY) as Severity[]).map((s) => {
              const m = SEVERITY[s];
              const on = severity === s;
              return (
                <button key={s} onClick={() => { setSeverity(on ? "" : s); setPage(1); }} aria-pressed={on}
                  className={cn("inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs cursor-pointer transition-colors",
                    on ? "border-border-strong bg-surface-3 text-text" : "border-border text-muted hover:text-text")}>
                  <m.icon className="h-3 w-3" style={{ color: toneVar[m.tone] }} />{m.label}
                </button>
              );
            })}
          </div>
          {q.data && <span className="ml-auto text-xs text-muted">{q.data.total} incident{q.data.total === 1 ? "" : "s"}</span>}
        </div>
        {q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} />
          : !q.data ? <div className="space-y-2 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          : q.data.items.length === 0 ? (
            <EmptyState icon={<ShieldCheck className="h-4.5 w-4.5" />}
              title={scope === "open" ? "No open incidents" : "No incidents match"}
              description={scope === "open" ? "Every blocking contract check passed on the latest batches." : "Try a different filter."}
              action={scope === "open" ? <ButtonLink href="/chaos" size="sm" variant="primary"><FlaskConical className="h-3.5 w-3.5" /> Open Chaos Lab</ButtonLink> : undefined} />
          ) : (
            <>
              <IncidentTable incidents={q.data.items} />
              <div className="flex items-center justify-between border-t border-border px-5 py-2.5 text-xs text-muted">
                <span>Page {page} of {pages}</span>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-3.5 w-3.5" />Prev</Button>
                  <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next<ChevronRight className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            </>
          )}
      </Card>
    </>
  );
}
