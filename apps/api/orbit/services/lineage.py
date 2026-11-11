"""Lineage graph: traversal and incident impact propagation.

Impact propagation represents *risk*, not proof of corruption. Given the set of assets
with open incidents (directly failed), every asset reachable downstream is classified
``POTENTIALLY_IMPACTED`` with its hop distance and the shortest dependency path, so
operators can see *why* an asset is at risk.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum

from sqlalchemy import select
from sqlalchemy.orm import Session

from orbit.models import Asset, Incident, IncidentStatus, LineageEdge


class HealthStatus(StrEnum):
    FAILED = "FAILED"  # directly failed: owns an open incident
    POTENTIALLY_IMPACTED = "POTENTIALLY_IMPACTED"  # downstream of a failure
    HEALTHY = "HEALTHY"
    UNKNOWN = "UNKNOWN"  # never materialised / no signal yet


OPEN_STATUSES = tuple(s.value for s in IncidentStatus if s != IncidentStatus.RESOLVED)


@dataclass
class Graph:
    nodes: set[str]
    down: dict[str, set[str]] = field(default_factory=dict)
    up: dict[str, set[str]] = field(default_factory=dict)

    @classmethod
    def from_edges(cls, nodes: Iterable[str], edges: Iterable[tuple[str, str]]) -> Graph:
        g = cls(set(nodes))
        for u, d in edges:
            g.nodes |= {u, d}
            g.down.setdefault(u, set()).add(d)
            g.up.setdefault(d, set()).add(u)
        return g

    def _bfs(self, start: str, adj: dict[str, set[str]]) -> dict[str, list[str]]:
        """Return {node: shortest path from start (inclusive)} for every reachable node."""
        paths: dict[str, list[str]] = {start: [start]}
        q = deque([start])
        while q:
            n = q.popleft()
            for m in sorted(adj.get(n, ())):
                if m not in paths:
                    paths[m] = paths[n] + [m]
                    q.append(m)
        paths.pop(start)
        return paths  # node -> [start, ..., node]

    def downstream(self, asset: str) -> dict[str, list[str]]:
        return self._bfs(asset, self.down)

    def upstream(self, asset: str) -> dict[str, list[str]]:
        return self._bfs(asset, self.up)

    def topological_order(self) -> list[str]:
        indeg = {n: len(self.up.get(n, ())) for n in self.nodes}
        q = deque(sorted(n for n, k in indeg.items() if k == 0))
        out: list[str] = []
        while q:
            n = q.popleft()
            out.append(n)
            for m in sorted(self.down.get(n, ())):
                indeg[m] -= 1
                if indeg[m] == 0:
                    q.append(m)
        if len(out) != len(self.nodes):
            raise ValueError("lineage graph contains a cycle")
        return out


def load_graph(session: Session) -> Graph:
    nodes = session.scalars(select(Asset.id)).all()
    edges = session.execute(select(LineageEdge.upstream_id, LineageEdge.downstream_id)).all()
    return Graph.from_edges(nodes, [(u, d) for u, d in edges])


def compute_impact(graph: Graph, failed: Iterable[str], asset_types: dict[str, str]) -> list[dict]:
    """Downstream impact for a set of failed assets, nearest first."""
    failed = set(failed)
    best: dict[str, dict] = {}
    for f in sorted(failed):
        for node, path in graph.downstream(f).items():
            if node in failed:
                continue
            # _bfs paths include the start node: [f, ..., node]
            if node not in best or len(path) - 1 < best[node]["distance"]:
                best[node] = {"asset_id": node, "asset_type": asset_types.get(node, "UNKNOWN"),
                              "distance": len(path) - 1, "path": path, "via": f}
    return sorted(best.values(), key=lambda x: (x["distance"], x["asset_id"]))


def classify_assets(session: Session, graph: Graph | None = None) -> dict[str, dict]:
    """Health classification for every asset, derived from open incidents + lineage."""
    graph = graph or load_graph(session)
    assets = {a.id: a for a in session.scalars(select(Asset))}
    open_incidents = session.scalars(select(Incident).where(Incident.status.in_(OPEN_STATUSES))).all()
    failed: dict[str, list[str]] = {}
    for inc in open_incidents:
        failed.setdefault(inc.asset_id, []).append(inc.id)
    impact = compute_impact(graph, failed.keys(), {a.id: a.asset_type for a in assets.values()})
    impacted = {i["asset_id"]: i for i in impact}
    out: dict[str, dict] = {}
    for aid, a in assets.items():
        if aid in failed:
            out[aid] = {"status": HealthStatus.FAILED, "incident_ids": failed[aid]}
        elif aid in impacted:
            out[aid] = {"status": HealthStatus.POTENTIALLY_IMPACTED, "via": impacted[aid]["via"],
                        "distance": impacted[aid]["distance"], "path": impacted[aid]["path"]}
        elif a.last_materialized_at is None and a.asset_type != "SOURCE":
            out[aid] = {"status": HealthStatus.UNKNOWN}
        else:
            out[aid] = {"status": HealthStatus.HEALTHY}
    return out
