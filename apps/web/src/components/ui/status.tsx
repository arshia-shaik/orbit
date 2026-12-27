"use client";

import {
  AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, CircleDot, Clock, Eye, FlaskConical, Hammer,
  HelpCircle, Loader2, type LucideIcon, Search, ShieldAlert, ShieldCheck, UserCheck, XCircle,
} from "lucide-react";

import { cn, titleCase } from "@/lib/format";
import type { HealthStatus, IncidentStatus, Severity } from "@/lib/types";

export type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "accent" | "accent2";

const toneText: Record<Tone, string> = {
  good: "text-good", warning: "text-warning", serious: "text-serious", critical: "text-critical",
  neutral: "text-muted", accent: "text-accent", accent2: "text-accent-2",
};
const toneBg: Record<Tone, string> = {
  good: "bg-good/10 border-good/25", warning: "bg-warning/10 border-warning/30", serious: "bg-serious/10 border-serious/30",
  critical: "bg-critical/12 border-critical/30", neutral: "bg-surface-3 border-border", accent: "bg-accent/10 border-accent/25",
  accent2: "bg-accent-2/10 border-accent-2/25",
};
export const toneVar: Record<Tone, string> = {
  good: "var(--good)", warning: "var(--warning)", serious: "var(--serious)", critical: "var(--critical)",
  neutral: "var(--neutral)", accent: "var(--accent)", accent2: "var(--accent-2)",
};

export const SEVERITY: Record<Severity, { tone: Tone; icon: LucideIcon; label: string }> = {
  CRITICAL: { tone: "critical", icon: AlertOctagon, label: "Critical" },
  HIGH: { tone: "serious", icon: AlertTriangle, label: "High" },
  MEDIUM: { tone: "warning", icon: AlertTriangle, label: "Medium" },
  LOW: { tone: "neutral", icon: CircleDot, label: "Low" },
};

export const INCIDENT_STATUS: Record<IncidentStatus, { tone: Tone; icon: LucideIcon; label: string }> = {
  DETECTED: { tone: "critical", icon: ShieldAlert, label: "Detected" },
  INVESTIGATING: { tone: "accent2", icon: Search, label: "Investigating" },
  REMEDIATION_PROPOSED: { tone: "accent2", icon: Hammer, label: "Fix proposed" },
  VALIDATING: { tone: "accent2", icon: FlaskConical, label: "Validating" },
  AWAITING_APPROVAL: { tone: "warning", icon: UserCheck, label: "Awaiting approval" },
  REMEDIATING: { tone: "accent", icon: Loader2, label: "Remediating" },
  VERIFYING: { tone: "accent", icon: Eye, label: "Verifying" },
  RESOLVED: { tone: "good", icon: ShieldCheck, label: "Resolved" },
  FAILED_REMEDIATION: { tone: "critical", icon: XCircle, label: "Remediation failed" },
  MANUAL_REVIEW: { tone: "warning", icon: HelpCircle, label: "Manual review" },
};

export const HEALTH: Record<HealthStatus, { tone: Tone; icon: LucideIcon; label: string }> = {
  HEALTHY: { tone: "good", icon: CheckCircle2, label: "Healthy" },
  POTENTIALLY_IMPACTED: { tone: "warning", icon: AlertTriangle, label: "Potentially impacted" },
  FAILED: { tone: "critical", icon: XCircle, label: "Failed" },
  UNKNOWN: { tone: "neutral", icon: CircleDashed, label: "Unknown" },
};

export const RUN_STATUS: Record<string, { tone: Tone; icon: LucideIcon; label: string }> = {
  SUCCESS: { tone: "good", icon: CheckCircle2, label: "Success" },
  FAILED: { tone: "critical", icon: XCircle, label: "Failed" },
  RUNNING: { tone: "accent", icon: Loader2, label: "Running" },
  PENDING: { tone: "neutral", icon: Clock, label: "Pending" },
  SKIPPED: { tone: "neutral", icon: CircleDashed, label: "Skipped" },
  UNKNOWN: { tone: "neutral", icon: CircleDashed, label: "No runs" },
};

function Pill({ tone, icon: Icon, label, className, spin }: { tone: Tone; icon: LucideIcon; label: string; className?: string; spin?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-[3px] text-[11px] font-medium leading-none", toneBg[tone], toneText[tone], className)}>
      <Icon className={cn("h-3 w-3", spin && "animate-spin")} aria-hidden />
      {label}
    </span>
  );
}

export const SeverityBadge = ({ severity, className }: { severity: Severity; className?: string }) => {
  const m = SEVERITY[severity] ?? SEVERITY.LOW;
  return <Pill {...m} className={className} />;
};

export const IncidentStatusBadge = ({ status, className }: { status: IncidentStatus; className?: string }) => {
  const m = INCIDENT_STATUS[status];
  return <Pill {...m} className={className} spin={status === "REMEDIATING"} />;
};

export const HealthBadge = ({ status, className }: { status: HealthStatus; className?: string }) => <Pill {...HEALTH[status]} className={className} />;

export const RunStatusBadge = ({ status, className }: { status: string; className?: string }) => {
  const m = RUN_STATUS[status] ?? RUN_STATUS.UNKNOWN;
  return <Pill {...m} className={className} spin={status === "RUNNING"} />;
};

export function StatusDot({ tone, pulse, className }: { tone: Tone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-block h-2 w-2 shrink-0 rounded-full", pulse && "animate-pulse-ring", className)}
      style={{ background: toneVar[tone], color: toneVar[tone] }} aria-hidden />
  );
}

/** Plain-language names for incident categories (the enum stays in tooltips, filters and the API). */
const CATEGORY_LABEL: Record<string, string> = {
  SCHEMA_DRIFT: "Format changed", DUPLICATE_KEYS: "Duplicate records", NULL_RATE_ANOMALY: "Missing values",
  MISSING_BATCH: "Delivery missing", REFERENTIAL_INTEGRITY: "Broken references", INVALID_VALUES: "Invalid values",
  EMPTY_OUTPUT: "Empty output", VOLUME_ANOMALY: "Partial delivery",
};
export const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? titleCase(c);

/** Small run-history strip: one tick per run, oldest → newest. */
export function RunStrip({ statuses, className }: { statuses: string[]; className?: string }) {
  return (
    <div className={cn("flex items-end gap-[2px]", className)} aria-label={`Last ${statuses.length} runs`}>
      {statuses.map((s, i) => (
        <span key={i} title={s} className="h-4 w-[5px] rounded-[2px]"
          style={{ background: s === "SUCCESS" ? "var(--good)" : s === "FAILED" ? "var(--critical)" : "var(--neutral)", opacity: s === "SUCCESS" ? 0.75 : 1 }} />
      ))}
    </div>
  );
}
