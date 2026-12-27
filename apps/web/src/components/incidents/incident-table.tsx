"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ago, bizDate, ms } from "@/lib/format";
import type { Incident } from "@/lib/types";

import { IncidentStatusBadge, SeverityBadge, categoryLabel } from "../ui/status";

export function IncidentTable({ incidents, compact = false }: { incidents: Incident[]; compact?: boolean }) {
  const router = useRouter();
  return (
    <>
    <ul className="divide-y divide-border/70 border-t border-border md:hidden">
      {incidents.map((i) => (
        <li key={i.id}>
          <Link href={`/incidents/${i.id}`} className="block px-5 py-3.5 transition-colors active:bg-surface-2">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xs text-text">{i.id}</span>
              <span className="text-[11px] text-faint">{ago(i.detected_at)}</span>
            </div>
            <p className="mt-1 text-[13px] font-medium leading-snug text-text">{i.title}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <SeverityBadge severity={i.severity} />
              <IncidentStatusBadge status={i.status} />
              <span className="text-[11px] text-muted">{categoryLabel(i.category)} · <span className="font-mono">{i.asset_id}</span></span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full min-w-[760px] text-left text-[13px]">
        <thead>
          <tr className="border-y border-border text-[11px] font-medium uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Incident</th>
            <th className="px-3 py-2.5 font-medium">Affected asset</th>
            <th className="px-3 py-2.5 font-medium">Failure category</th>
            <th className="px-3 py-2.5 font-medium">Severity</th>
            <th className="px-3 py-2.5 font-medium">Detected</th>
            {!compact && <th className="px-3 py-2.5 font-medium">Latency</th>}
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-5 py-2.5 text-right font-medium">Action</th>
          </tr>
        </thead>
        <tbody>
          {incidents.map((i) => (
            <tr key={i.id} onClick={() => router.push(`/incidents/${i.id}`)}
              className="group cursor-pointer border-b border-border/70 transition-colors last:border-0 hover:bg-surface-2">
              <td className="px-5 py-3">
                <div className="font-mono text-xs text-text">{i.id}</div>
                {!compact && <div className="mt-0.5 max-w-[280px] truncate text-xs text-muted">{i.title}</div>}
              </td>
              <td className="px-3 py-3 font-mono text-xs text-text-2">{i.asset_id}</td>
              <td className="px-3 py-3 text-text-2">{categoryLabel(i.category)}</td>
              <td className="px-3 py-3"><SeverityBadge severity={i.severity} /></td>
              <td className="px-3 py-3 text-xs text-muted">
                <div>{ago(i.detected_at)}</div>
                <div className="text-faint">batch {bizDate(i.business_date)}</div>
              </td>
              {!compact && <td className="px-3 py-3 text-xs tabular text-muted">{ms(i.detection_latency_ms)}</td>}
              <td className="px-3 py-3"><IncidentStatusBadge status={i.status} /></td>
              <td className="px-5 py-3 text-right">
                <Link href={`/incidents/${i.id}`} onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent opacity-80 group-hover:opacity-100">
                  {i.status === "RESOLVED" ? "Review" : "Investigate"} <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}
