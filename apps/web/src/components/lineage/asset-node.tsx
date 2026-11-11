"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  BarChart3, Database, FileInput, Layers, LayoutDashboard, ShieldAlert, Sparkles, Workflow, type LucideIcon,
} from "lucide-react";
import { memo } from "react";

import { cn, compact } from "@/lib/format";
import type { LineageNode } from "@/lib/types";

import { HEALTH, toneVar } from "../ui/status";

export const TYPE_META: Record<string, { icon: LucideIcon; label: string }> = {
  SOURCE: { icon: FileInput, label: "Source" },
  RAW: { icon: Database, label: "Raw table" },
  CURATED: { icon: Layers, label: "Curated table" },
  TRANSFORMATION: { icon: Workflow, label: "Transformation" },
  ANALYTICS: { icon: BarChart3, label: "Analytics model" },
  DASHBOARD: { icon: LayoutDashboard, label: "Dashboard" },
};

export type AssetNodeData = LineageNode & { emphasis: "normal" | "dim" | "focus" | "upstream" | "downstream" } & Record<string, unknown>;

export const AssetNode = memo(function AssetNode({ data, selected }: NodeProps & { data: AssetNodeData }) {
  const status = data.health?.status ?? "UNKNOWN";
  const h = HEALTH[status];
  const t = TYPE_META[data.asset_type] ?? TYPE_META.RAW;
  const Icon = t.icon;
  const ring =
    data.emphasis === "upstream" ? "ring-1 ring-accent-2/70" :
    data.emphasis === "downstream" ? "ring-1 ring-accent/70" : "";
  return (
    <div
      className={cn(
        "group relative h-[62px] w-[184px] overflow-hidden rounded-xl border transition-all duration-200 hover:-translate-y-0.5",
        selected ? "border-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_22%,transparent),0_0_28px_-4px_var(--accent)]"
          : status === "FAILED" ? "border-critical/70 shadow-[0_0_26px_-6px_var(--critical)]"
          : status === "POTENTIALLY_IMPACTED" ? "border-warning/50 shadow-[0_0_20px_-8px_var(--warning)]" : "border-border-strong",
        data.emphasis === "dim" && "opacity-25 saturate-50",
        ring,
        data.asset_type === "TRANSFORMATION" && "border-dashed",
      )}
    >
      <span className="absolute inset-0" aria-hidden
        style={{ background: `linear-gradient(135deg, color-mix(in oklab, ${toneVar[h.tone]} ${status === "HEALTHY" ? 5 : 14}%, var(--surface)), var(--surface) 65%)` }} />
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: toneVar[h.tone], boxShadow: `0 0 10px ${toneVar[h.tone]}` }} aria-hidden />
      {status === "FAILED" && <span className="absolute inset-0 animate-pulse bg-critical/[0.06]" aria-hidden />}
      <Handle type="target" position={Position.Top} className="!h-1.5 !w-1.5 !border-0 !bg-[var(--axis)]" />
      <Handle type="source" position={Position.Bottom} className="!h-1.5 !w-1.5 !border-0 !bg-[var(--axis)]" />
      <div className="relative flex h-full items-center gap-2 pl-3 pr-2.5">
        <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-text-2">
          <Icon className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[12px] font-medium text-text">{data.id}</div>
          <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[10.5px] text-muted">
            <span>{t.label}</span>
            {data.row_count != null && <><span className="text-faint">·</span><span className="tabular">{compact(data.row_count)}</span></>}
          </div>
          <div className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-[10px] font-medium" style={{ color: toneVar[h.tone] }}>
            <h.icon className="h-2.5 w-2.5" /> {h.label}
          </div>
        </div>
        {data.open_incidents > 0 && (
          <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded bg-critical/15 px-1 py-0.5 text-[10px] font-semibold text-critical">
            <ShieldAlert className="h-2.5 w-2.5" />{data.open_incidents}
          </span>
        )}
        {data.asset_type === "TRANSFORMATION" && (
          <Sparkles className="absolute right-2 top-2 h-3 w-3 text-faint" aria-hidden />
        )}
      </div>
    </div>
  );
});
