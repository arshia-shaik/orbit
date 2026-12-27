"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { HEALTH, toneVar } from "@/components/ui/status";
import type { LineageNode } from "@/lib/types";

/**
 * The platform as an orbital system: every lineage asset is a satellite on the ring of its
 * layer — sources on the outside, dashboards closest to the core — coloured by the health
 * the backend computed for it. Data "falls inward" along the spokes. Hover pauses the orbit
 * and shows the asset in the core; click opens it in the Data map.
 */
const S = 440, C = S / 2;
export const RINGS = [
  { type: "SOURCE", label: "sources", help: "Source systems: where data comes from (shop, payments, warehouse)", r: 200, period: 140, dir: 1 },
  { type: "RAW", label: "raw", help: "Raw copies: each delivery exactly as it arrived, never edited", r: 170, period: 120, dir: -1 },
  { type: "CURATED", label: "cleaned", help: "Cleaned tables: deliveries that passed every check", r: 140, period: 100, dir: 1 },
  { type: "TRANSFORMATION", label: "jobs", help: "Jobs: SQL steps that combine cleaned tables", r: 110, period: 84, dir: -1 },
  { type: "ANALYTICS", label: "reports", help: "Reports: business tables such as revenue per day", r: 82, period: 64, dir: 1 },
  { type: "DASHBOARD", label: "dashboards", help: "Dashboards: what managers actually look at", r: 58, period: 52, dir: -1 },
] as const;

export function OrbitMap({ nodes }: { nodes: LineageNode[] }) {
  const router = useRouter();
  const [hover, setHover] = useState<LineageNode | null>(null);
  const healthy = nodes.filter((n) => n.health?.status === "HEALTHY").length;
  const frac = nodes.length ? healthy / nodes.length : 0;
  const coreR = 36, circ = 2 * Math.PI * coreR;
  const worst = nodes.some((n) => n.health?.status === "FAILED") ? "critical"
    : nodes.some((n) => n.health?.status === "POTENTIALLY_IMPACTED") ? "warning" : "good";
  const hs = hover ? HEALTH[hover.health?.status ?? "UNKNOWN"] : null;

  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="orbit h-auto w-full max-w-[440px] overflow-visible" role="img"
      aria-label={`Orbit map of ${nodes.length} assets: ${healthy} healthy`}>
      <defs>
        <radialGradient id="orbit-core" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor={`var(--${worst})`} stopOpacity="0.35" />
          <stop offset="1" stopColor={`var(--${worst})`} stopOpacity="0" />
        </radialGradient>
        <linearGradient id="orbit-spoke" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent-2)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0.5" />
        </linearGradient>
        <filter id="orbit-glow" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      {/* core glow + data streams falling inward */}
      <circle cx={C} cy={C} r={130} fill="url(#orbit-core)" className="transition-all duration-700" />
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x1 = C + Math.cos(a) * 214, y1 = C + Math.sin(a) * 214, x2 = C + Math.cos(a) * 44, y2 = C + Math.sin(a) * 44;
        return (
          <g key={i} aria-hidden>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--border)" strokeWidth={1} />
            <circle r={1.6} fill="var(--accent)" opacity={0.9} className="orbit-particle">
              <animateMotion dur={`${3.2 + (i % 3) * 0.7}s`} begin={`${i * 0.45}s`} repeatCount="indefinite" path={`M ${x1} ${y1} L ${x2} ${y2}`} />
            </circle>
          </g>
        );
      })}

      {RINGS.map((ring) => {
        const items = nodes.filter((n) => n.asset_type === ring.type);
        return (
          <g key={ring.type}>
            <circle cx={C} cy={C} r={ring.r} fill="none" stroke="var(--border-strong)" strokeWidth={1} strokeDasharray="2 5" />
            <g className="orbit-ring" style={{ animationDuration: `${ring.period}s`, animationDirection: ring.dir > 0 ? "normal" : "reverse", transformOrigin: `${C}px ${C}px` }}>
              {items.map((n, i) => {
                const a = (i / items.length) * Math.PI * 2 + ring.r / 37;
                const x = C + Math.cos(a) * ring.r, y = C + Math.sin(a) * ring.r;
                const st = n.health?.status ?? "UNKNOWN";
                const color = toneVar[HEALTH[st].tone];
                const hot = st === "FAILED" || st === "POTENTIALLY_IMPACTED";
                return (
                  <g key={n.id} className="cursor-pointer" onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(null)}
                    onClick={() => router.push(`/lineage?asset=${encodeURIComponent(n.id)}`)}>
                    <circle cx={x} cy={y} r={14} fill="transparent" />
                    {hot && <circle cx={x} cy={y} r={st === "FAILED" ? 11 : 9} fill={color} opacity={0.18} className={st === "FAILED" ? "orbit-pulse" : undefined} style={{ transformOrigin: `${x}px ${y}px` }} />}
                    <circle cx={x} cy={y} r={hover?.id === n.id ? 7.5 : st === "FAILED" ? 6.5 : 5} fill={color} stroke="var(--bg)" strokeWidth={2}
                      filter={hot ? "url(#orbit-glow)" : undefined} className="transition-all duration-200" />
                  </g>
                );
              })}
            </g>
            <text x={C + 6} y={C - ring.r + 3.5} fontSize={9.5} fill="var(--faint)" className="orbit-label select-none" aria-hidden>{ring.label}</text>
          </g>
        );
      })}

      {/* core: share of assets healthy, or the hovered asset */}
      <circle cx={C} cy={C} r={coreR + 7} fill="var(--surface)" stroke="var(--border-strong)" />
      <circle cx={C} cy={C} r={coreR} fill="none" stroke="var(--surface-3)" strokeWidth={4} />
      <circle cx={C} cy={C} r={coreR} fill="none" stroke={`var(--${worst})`} strokeWidth={4} strokeLinecap="round"
        strokeDasharray={`${circ * frac} ${circ}`} transform={`rotate(-90 ${C} ${C})`} className="transition-all duration-700" />
      {hover && hs ? (
        <>
          <text x={C} y={C - 3} textAnchor="middle" fontSize={8.5} fontFamily="var(--font-mono)" fill="var(--text)">
            {hover.id.length > 15 ? `${hover.id.slice(0, 14)}…` : hover.id}
          </text>
          <text x={C} y={C + 10} textAnchor="middle" fontSize={8.5} fill={toneVar[hs.tone]}>{hs.label}</text>
        </>
      ) : (
        <>
          <text x={C} y={C + 4} textAnchor="middle" fontSize={17} fontWeight={600} fontFamily="var(--font-display)" fill="var(--text)">
            {healthy}<tspan fontSize={11} fill="var(--faint)">/{nodes.length}</tspan>
          </text>
          <text x={C} y={C + 17} textAnchor="middle" fontSize={7.5} letterSpacing="0.12em" fill="var(--muted)">HEALTHY</text>
        </>
      )}
    </svg>
  );
}
