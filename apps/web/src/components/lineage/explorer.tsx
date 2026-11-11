"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Background, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Maximize2, Radar } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useMemo, useState } from "react";

import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import type { HealthStatus, LineageGraph } from "@/lib/types";

import { Button, Card, ErrorState, PageHeader, Segmented, Skeleton } from "../ui/primitives";
import { HEALTH, toneVar } from "../ui/status";
import { AssetNode, type AssetNodeData } from "./asset-node";
import { AssetPanel } from "./asset-panel";
import { closure, layoutGraph, NODE_H, NODE_W } from "./layout";

const nodeTypes = { asset: AssetNode };
type Mode = "both" | "upstream" | "downstream";
type Filter = "ALL" | HealthStatus;

export function LineageExplorer() {
  const q = useQuery({ queryKey: ["lineage"], queryFn: api.lineage });
  return (
    <>
      <PageHeader eyebrow="Lineage Explorer" title="Data dependency graph"
        description="Every asset from source system to dashboard. Select a node to trace its dependencies; impact propagation shows which downstream assets are at risk when something fails." />
      {q.isError ? <Card><ErrorState error={q.error} retry={() => q.refetch()} /></Card>
        : !q.data ? <Skeleton className="h-[680px] rounded-xl" />
        : <ReactFlowProvider><Graph graph={q.data} /></ReactFlowProvider>}
    </>
  );
}

function Graph({ graph }: { graph: LineageGraph }) {
  const router = useRouter();
  const params = useSearchParams();
  const selected = params.get("asset");
  const [mode, setMode] = useState<Mode>("both");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [showImpact, setShowImpact] = useState(true);
  const rf = useReactFlow();
  const { resolvedTheme } = useTheme();

  const select = useCallback((id: string | null) => {
    router.replace(id ? `/lineage?asset=${encodeURIComponent(id)}` : "/lineage", { scroll: false });
  }, [router]);

  const positions = useMemo(() => layoutGraph(graph), [graph]);
  const { up, down } = useMemo(() => {
    const up = new Map<string, string[]>(), down = new Map<string, string[]>();
    graph.edges.forEach((e) => {
      up.set(e.target, [...(up.get(e.target) ?? []), e.source]);
      down.set(e.source, [...(down.get(e.source) ?? []), e.target]);
    });
    return { up, down };
  }, [graph]);

  const ups = useMemo(() => (selected && mode !== "downstream" ? closure(selected, up) : new Set<string>()), [selected, mode, up]);
  const downs = useMemo(() => (selected && mode !== "upstream" ? closure(selected, down) : new Set<string>()), [selected, mode, down]);
  const status = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.health?.status ?? "UNKNOWN"])), [graph]);

  const nodes: Node<AssetNodeData>[] = useMemo(() => graph.nodes.map((n) => {
    const p = positions.get(n.id)!;
    let emphasis: AssetNodeData["emphasis"] = "normal";
    if (selected) emphasis = n.id === selected ? "focus" : ups.has(n.id) ? "upstream" : downs.has(n.id) ? "downstream" : "dim";
    if (filter !== "ALL" && status.get(n.id) !== filter && emphasis !== "focus") emphasis = "dim";
    return { id: n.id, type: "asset", position: { x: p.x, y: p.y }, data: { ...n, emphasis }, selected: n.id === selected,
      width: NODE_W, height: NODE_H };
  }), [graph, positions, selected, ups, downs, filter, status]);

  const edges: Edge[] = useMemo(() => graph.edges.map((e) => {
    const s = status.get(e.source), t = status.get(e.target);
    const impact = showImpact && (s === "FAILED" || s === "POTENTIALLY_IMPACTED") && (t === "POTENTIALLY_IMPACTED");
    const inSel = selected && ((ups.has(e.source) || e.source === selected) && (ups.has(e.target) || e.target === selected)
      || (downs.has(e.source) || e.source === selected) && (downs.has(e.target) || e.target === selected));
    const color = impact ? (s === "FAILED" ? "var(--critical)" : "var(--warning)")
      : inSel ? (ups.has(e.source) || ups.has(e.target) ? "var(--accent-2)" : "var(--accent)") : "var(--axis)";
    const dim = (selected && !inSel) || (filter !== "ALL" && status.get(e.source) !== filter && status.get(e.target) !== filter);
    return {
      id: String(e.id), source: e.source, target: e.target, type: "smoothstep", animated: impact || !!inSel,
      style: { stroke: color, strokeWidth: impact || inSel ? 1.8 : 1.2, opacity: dim ? 0.15 : 1 },
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color },
    };
  }), [graph, status, showImpact, selected, ups, downs, filter]);

  // focus the viewport on the selected asset's dependency closure (or the whole graph)
  useEffect(() => {
    const ids = selected ? [selected, ...ups, ...downs] : null;
    const t = setTimeout(() => rf.fitView({ padding: 0.14, duration: 350, nodes: ids ? ids.map((id) => ({ id })) : undefined }), 60);
    return () => clearTimeout(t);
  }, [rf, selected, ups, downs]);

  const failed = graph.nodes.filter((n) => n.health?.status === "FAILED").map((n) => n.id);

  return (
    <div className="grid gap-0 overflow-hidden rounded-xl border border-border bg-surface shadow-card lg:grid-cols-[1fr_380px]"
      style={{ gridTemplateColumns: selected ? undefined : "1fr" }}>
      <div className="relative flex h-[calc(100vh-210px)] min-h-[600px] flex-col">
        <div className="z-10 flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2.5">
          <Segmented<Filter> size="sm" value={filter} onChange={setFilter} options={[
            { value: "ALL", label: `All ${graph.nodes.length}` },
            ...(["FAILED", "POTENTIALLY_IMPACTED", "HEALTHY", "UNKNOWN"] as HealthStatus[]).map((s) => ({
              value: s, label: <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: toneVar[HEALTH[s].tone] }} />{HEALTH[s].label} {graph.summary[s] ?? 0}</span>,
            })),
          ]} />
          {selected && (
            <Segmented<Mode> size="sm" value={mode} onChange={setMode} options={[
              { value: "both", label: "Up + downstream" }, { value: "upstream", label: "Upstream" }, { value: "downstream", label: "Downstream" },
            ]} />
          )}
          <button onClick={() => setShowImpact((v) => !v)} aria-pressed={showImpact}
            className={cn("inline-flex h-[26px] items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium cursor-pointer",
              showImpact ? "border-warning/40 bg-warning/10 text-warning" : "border-border bg-surface-2 text-muted")}>
            <Radar className="h-3 w-3" /> Impact propagation
          </button>
          {failed.length > 0 && (
            <Button size="sm" variant="danger" onClick={() => { select(failed[0]); setMode("downstream"); }}>
              Trace failure from {failed[0]}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => rf.fitView({ padding: 0.12, duration: 300 })}>
            <Maximize2 className="h-3 w-3" /> Fit
          </Button>
        </div>
        <div className="relative min-h-0 flex-1">
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onNodeClick={(_, n) => select(n.id === selected ? null : n.id)}
          onPaneClick={() => select(null)}
          nodesDraggable={false} nodesConnectable={false} edgesFocusable={false}
          minZoom={0.3} maxZoom={1.6} fitView fitViewOptions={{ padding: 0.12 }}
          proOptions={{ hideAttribution: true }} colorMode={resolvedTheme === "light" ? "light" : "dark"}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--border-strong)" />
          <Controls showInteractive={false} position="bottom-left" />
          {!selected && <MiniMap position="bottom-right" pannable zoomable maskColor="color-mix(in oklab, var(--bg) 70%, transparent)"
            nodeColor={(n) => toneVar[HEALTH[(n.data as unknown as AssetNodeData).health?.status ?? "UNKNOWN"].tone]} nodeBorderRadius={4} />}
        </ReactFlow>
        <div className="pointer-events-none absolute bottom-3 left-14 hidden gap-4 rounded-lg border border-border bg-surface/90 px-3 py-1.5 text-[10.5px] text-muted backdrop-blur md:flex">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-accent-2" />upstream</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-accent" />downstream</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-warning" />impact path</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border border-dashed border-border-strong" />transformation</span>
        </div>
        </div>
      </div>
      {selected && (
        <div className="h-[calc(100vh-210px)] min-h-[600px] max-lg:h-auto">
          <AssetPanel assetId={selected} onClose={() => select(null)} onSelect={(id) => select(id)} />
        </div>
      )}
    </div>
  );
}
