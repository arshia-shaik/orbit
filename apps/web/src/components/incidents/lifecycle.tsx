"use client";

import { Check } from "lucide-react";

import { cn } from "@/lib/format";
import type { AuditEvent, IncidentStatus } from "@/lib/types";

import { INCIDENT_STATUS } from "../ui/status";

const HAPPY: IncidentStatus[] = ["DETECTED", "INVESTIGATING", "REMEDIATION_PROPOSED", "VALIDATING", "AWAITING_APPROVAL",
  "REMEDIATING", "VERIFYING", "RESOLVED"];

/** Lifecycle stepper. Visited states come from the audit trail, not from client assumptions. */
export function Lifecycle({ status, timeline }: { status: IncidentStatus; timeline: AuditEvent[] }) {
  const visited = new Set<string>(["DETECTED", ...timeline.filter((e) => e.action === "incident.status_changed").map((e) => e.payload.to as string)]);
  const branch = status === "MANUAL_REVIEW" || status === "FAILED_REMEDIATION" || visited.has("MANUAL_REVIEW") || visited.has("FAILED_REMEDIATION");
  const currentIdx = HAPPY.indexOf(status);
  return (
    <div>
      <ol className="flex items-center overflow-x-auto pb-1" aria-label="Incident lifecycle">
        {HAPPY.map((s, i) => {
          const done = visited.has(s) && (currentIdx === -1 ? true : i < currentIdx || status === "RESOLVED");
          const current = s === status;
          const m = INCIDENT_STATUS[s];
          return (
            <li key={s} className="flex min-w-0 flex-1 items-center last:flex-none">
              <div className="flex flex-col items-center gap-1.5">
                <span className={cn("grid h-6 w-6 place-items-center rounded-full border text-[10px] font-semibold transition-colors",
                  current ? "border-accent bg-accent text-[#04201d] shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_20%,transparent)]"
                    : done ? "border-accent/50 bg-accent/15 text-accent" : "border-border-strong bg-surface-2 text-faint")}>
                  {done && !current ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                <span className={cn("whitespace-nowrap text-[10.5px]", current ? "font-semibold text-text" : done ? "text-text-2" : "text-faint")}>{m.label}</span>
              </div>
              {i < HAPPY.length - 1 && <span className={cn("mx-1.5 mb-5 h-px min-w-4 flex-1", done && visited.has(HAPPY[i + 1]) ? "bg-accent/50" : "bg-border-strong")} />}
            </li>
          );
        })}
      </ol>
      {branch && (
        <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
          {(["MANUAL_REVIEW", "FAILED_REMEDIATION"] as IncidentStatus[]).filter((s) => visited.has(s) || status === s).map((s) => (
            <span key={s} className={cn("rounded-md border px-2 py-1", status === s ? "border-warning/40 bg-warning/10 text-warning" : "border-border text-muted")}>
              ↳ {INCIDENT_STATUS[s].label}{status === s ? " (current)" : " (visited)"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
