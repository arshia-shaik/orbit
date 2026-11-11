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
  const reached = currentIdx === -1 ? Math.max(...HAPPY.map((s, i) => (visited.has(s) ? i : 0))) : currentIdx;
  const resolved = status === "RESOLVED";
  return (
    <div>
      <div className="relative">
        {/* track + progress fill */}
        <div className="absolute left-[14px] right-[14px] top-[13px] h-[2px] rounded-full bg-border-strong" aria-hidden />
        <div className="absolute left-[14px] top-[13px] h-[2px] rounded-full transition-[width] duration-700"
          style={{ width: `calc((100% - 28px) * ${reached / (HAPPY.length - 1)})`, background: resolved ? "var(--good)" : "linear-gradient(90deg, var(--accent-2), var(--accent))", boxShadow: "0 0 10px var(--accent)" }} aria-hidden />
        <ol className="relative flex justify-between" aria-label="Incident lifecycle">
          {HAPPY.map((s, i) => {
            const done = visited.has(s) && (currentIdx === -1 ? true : i < currentIdx || resolved);
            const current = s === status;
            const m = INCIDENT_STATUS[s];
            const Icon = m.icon;
            return (
              <li key={s} className="flex w-0 flex-1 flex-col items-center gap-2 first:items-start last:items-end" aria-current={current ? "step" : undefined}>
                <span className={cn("relative grid h-7 w-7 place-items-center rounded-full border transition-all duration-300",
                  current && !resolved ? "border-accent bg-accent text-[#03201c] shadow-[0_0_0_5px_color-mix(in_oklab,var(--accent)_18%,transparent),0_0_22px_var(--accent)]"
                    : current && resolved ? "border-good bg-good text-[#03201c] shadow-[0_0_0_5px_color-mix(in_oklab,var(--good)_18%,transparent),0_0_22px_var(--good)]"
                    : done ? "border-accent/60 bg-surface text-accent" : "border-border-strong bg-surface text-faint")}>
                  {current && !resolved && <span className="absolute inset-0 animate-ping rounded-full bg-accent/30" aria-hidden />}
                  {done && !current ? <Check className="h-3.5 w-3.5" /> : <Icon className={cn("h-3.5 w-3.5", s === "REMEDIATING" && current && "animate-spin")} />}
                </span>
                <span className={cn("hidden whitespace-nowrap text-[11px] sm:block", current ? "font-semibold text-text" : done ? "text-text-2" : "text-faint")}>{m.label}</span>
              </li>
            );
          })}
        </ol>
      </div>
      {branch && (
        <div className="mt-4 flex flex-wrap gap-2 text-[11px]">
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
