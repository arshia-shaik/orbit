import type { LineageGraph } from "@/lib/types";

export const NODE_W = 184;
export const NODE_H = 62;
const SIBLING_GAP = 22; // horizontal gap between nodes of the same rank
const RANK_GAP = 54; // vertical gap between ranks

const DOMAIN_ORDER = ["customers", "products", "inventory", "orders", "payments"];

/**
 * Deterministic layered (top → bottom) layout:
 *   rank   = longest path from a root (so every edge points down)
 *   order  = domain order for roots, then barycentre of upstream positions (two sweeps)
 * Avoids a layout dependency and keeps positions stable between refreshes.
 */
export function layoutGraph(g: LineageGraph): Map<string, { x: number; y: number; rank: number }> {
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  g.nodes.forEach((n) => { up.set(n.id, []); down.set(n.id, []); });
  g.edges.forEach((e) => { up.get(e.target)?.push(e.source); down.get(e.source)?.push(e.target); });

  const rank = new Map<string, number>();
  const visit = (id: string): number => {
    if (rank.has(id)) return rank.get(id)!;
    const ups = up.get(id) ?? [];
    const r = ups.length ? Math.max(...ups.map(visit)) + 1 : 0;
    rank.set(id, r);
    return r;
  };
  g.nodes.forEach((n) => visit(n.id));

  const cols = new Map<number, string[]>();
  g.nodes.forEach((n) => { const r = rank.get(n.id)!; cols.set(r, [...(cols.get(r) ?? []), n.id]); });
  const domain = (id: string) => {
    const i = DOMAIN_ORDER.findIndex((d) => id.startsWith(d));
    return i === -1 ? 99 : i;
  };
  const maxRank = Math.max(...cols.keys());
  const pos = new Map<string, number>();
  for (let r = 0; r <= maxRank; r++) {
    const ids = cols.get(r) ?? [];
    if (r === 0) ids.sort((a, b) => domain(a) - domain(b) || a.localeCompare(b));
    else {
      const bary = (id: string) => {
        const ps = (up.get(id) ?? []).map((u) => pos.get(u) ?? 0);
        return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0;
      };
      ids.sort((a, b) => bary(a) - bary(b) || a.localeCompare(b));
    }
    // spread rows evenly around the column's barycentre
    ids.forEach((id, i) => pos.set(id, r === 0 ? i : i));
    cols.set(r, ids);
  }
  // each rank is a centred row (a 7-rank × 5-wide graph fits a landscape canvas far better top→bottom)
  const widest = Math.max(...[...cols.values()].map((c) => c.length));
  const out = new Map<string, { x: number; y: number; rank: number }>();
  for (const [r, ids] of cols) {
    const offset = ((widest - ids.length) * (NODE_W + SIBLING_GAP)) / 2;
    ids.forEach((id, i) => out.set(id, { x: offset + i * (NODE_W + SIBLING_GAP), y: r * (NODE_H + RANK_GAP), rank: r }));
  }
  return out;
}

export function closure(start: string, adj: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const n = stack.pop()!;
    for (const m of adj.get(n) ?? []) if (!seen.has(m)) { seen.add(m); stack.push(m); }
  }
  return seen;
}
