"""Assets, lineage, pipelines and runs."""

from __future__ import annotations

import time
from collections import defaultdict

import pyarrow.parquet as pq
from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy import Integer, cast, func, select
from sqlalchemy.orm import Session

from orbit.api.deps import ID_PATTERN, Paging, not_found, paging
from orbit.api.schemas import (
    AssetHealth,
    AssetOut,
    CheckOut,
    IncidentOut,
    LineageEdgeOut,
    LineageGraph,
    LineageNode,
    Page,
    PipelineOut,
    QualityResultOut,
    RunDetail,
    RunLogOut,
    RunOut,
    TraversalOut,
)
from orbit.db import get_session
from orbit.models import (
    Asset,
    Incident,
    LineageEdge,
    Pipeline,
    PipelineRun,
    QualityCheck,
    QualityResult,
    RunLog,
    RunStatus,
)
from orbit.services.contracts import contracts
from orbit.services.lineage import OPEN_STATUSES, classify_assets, compute_impact, load_graph
from orbit.services.metrics import latest_runs
from orbit.services.quality import sanitize_rows
from orbit.services.workspace import Workspace

router = APIRouter(prefix="/api", tags=["catalog"])


def _pass_rates(session: Session) -> dict[str, float]:
    rows = session.execute(select(QualityResult.asset_id, func.count(), func.sum(cast(QualityResult.passed, Integer)))
                           .group_by(QualityResult.asset_id)).all()
    return {a: (p or 0) / n for a, n, p in rows if n}


def _asset_out(a: Asset, health: dict, rates: dict[str, float]) -> dict:
    return {**AssetOut.model_validate(a).model_dump(), "health": AssetHealth(**health.get(a.id, {"status": "UNKNOWN"})),
            "quality_pass_rate": rates.get(a.id)}


@router.get("/assets", response_model=list[AssetOut], summary="All monitored assets with derived health")
def list_assets(asset_type: str | None = Query(None), status: str | None = Query(None),
                session: Session = Depends(get_session)):
    health = classify_assets(session)
    rates = _pass_rates(session)
    q = select(Asset).order_by(Asset.id)
    if asset_type:
        q = q.where(Asset.asset_type == asset_type.upper())
    out = [_asset_out(a, health, rates) for a in session.scalars(q)]
    if status:
        out = [a for a in out if a["health"].status == status.upper()]
    return out


@router.get("/assets/{asset_id}", summary="Asset detail: metadata, checks, runs, incidents, preview")
def get_asset(asset_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    a = session.get(Asset, asset_id)
    if a is None:
        raise not_found("asset", asset_id)
    graph = load_graph(session)
    health = classify_assets(session, graph)
    types = dict(session.execute(select(Asset.id, Asset.asset_type)).all())
    checks = session.scalars(select(QualityCheck).where(QualityCheck.asset_id == asset_id).order_by(QualityCheck.id)).all()
    latest_by_check = {}
    for c in checks:
        r = session.scalar(select(QualityResult).where(QualityResult.check_id == c.id)
                           .order_by(QualityResult.executed_at.desc()).limit(1))
        hist = session.execute(select(QualityResult.passed).where(QualityResult.check_id == c.id)
                               .order_by(QualityResult.executed_at.desc()).limit(14)).scalars().all()
        latest_by_check[c.id] = {"latest": QualityResultOut.model_validate(r).model_dump() if r else None,
                                 "history": list(reversed(hist))}
    runs = []
    if a.produced_by_pipeline_id:
        runs = session.scalars(select(PipelineRun).where(PipelineRun.pipeline_id == a.produced_by_pipeline_id)
                               .order_by(PipelineRun.created_at.desc()).limit(10)).all()
    related = {asset_id} | ({a.produced_by_pipeline_id} if a.produced_by_pipeline_id else set())
    incidents = session.scalars(select(Incident).where(Incident.asset_id.in_(related))
                                .order_by(Incident.detected_at.desc()).limit(10)).all()
    schema = None
    if a.contract_name:
        c = contracts()[a.contract_name]
        schema = {"contract": c.name, "version": c.version, "owner": c.owner, "primary_key": c.primary_key,
                  "cadence": c.cadence, "columns": [col.model_dump() for col in c.columns],
                  "foreign_keys": [fk.model_dump() for fk in c.foreign_keys]}
    return {
        "asset": _asset_out(a, health, _pass_rates(session)),
        "upstream": [{"asset_id": k, "distance": len(v) - 1, "asset_type": types.get(k)}
                     for k, v in sorted(graph.upstream(asset_id).items(), key=lambda x: len(x[1]))],
        "downstream": [{"asset_id": k, "distance": len(v) - 1, "asset_type": types.get(k)}
                       for k, v in sorted(graph.downstream(asset_id).items(), key=lambda x: len(x[1]))],
        "checks": [{**CheckOut.model_validate(c).model_dump(), **latest_by_check[c.id]} for c in checks],
        "recent_runs": [RunOut.model_validate(r) for r in runs],
        "incidents": [IncidentOut.model_validate(i) for i in incidents],
        "schema": schema,
        "preview": _preview(a),
    }


def _preview(a: Asset, limit: int = 8) -> dict | None:
    ws = Workspace()
    files = []
    if a.layer == "clean" and a.contract_name:
        files = ws.clean_files(a.contract_name)[-1:]
    elif a.layer in ("analytics", "serving"):
        f = ws.curated(a.id)
        files = [f] if f.exists() else []
    if not files:
        return None
    t = pq.read_table(files[0]).slice(0, limit)
    return {"source_file": files[0].name, "columns": t.column_names, "rows": sanitize_rows(t.to_pylist())}


@router.get("/lineage", response_model=LineageGraph, summary="Full lineage graph with health classification")
def lineage(session: Session = Depends(get_session)):
    graph = load_graph(session)
    health = classify_assets(session, graph)
    rates = _pass_rates(session)
    open_counts = dict(session.execute(select(Incident.asset_id, func.count()).where(Incident.status.in_(OPEN_STATUSES))
                                       .group_by(Incident.asset_id)).all())
    nodes = []
    for a in session.scalars(select(Asset)):
        nodes.append(LineageNode(**_asset_out(a, health, rates), upstream_count=len(graph.up.get(a.id, ())),
                                 downstream_count=len(graph.down.get(a.id, ())), open_incidents=open_counts.get(a.id, 0)))
    edges = [LineageEdgeOut(id=e.id, source=e.upstream_id, target=e.downstream_id, pipeline_id=e.pipeline_id)
             for e in session.scalars(select(LineageEdge))]
    summary: dict[str, int] = defaultdict(int)
    for n in nodes:
        summary[n.health.status] += 1
    return LineageGraph(nodes=nodes, edges=edges, summary=dict(summary))


@router.get("/lineage/{asset_id}/traverse", response_model=TraversalOut, summary="Upstream/downstream closure with paths")
def traverse(asset_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    if session.get(Asset, asset_id) is None:
        raise not_found("asset", asset_id)
    graph = load_graph(session)
    types = dict(session.execute(select(Asset.id, Asset.asset_type)).all())
    t0 = time.perf_counter()
    up = graph.upstream(asset_id)
    down = compute_impact(graph, [asset_id], types)
    ms = (time.perf_counter() - t0) * 1000
    return TraversalOut(
        asset_id=asset_id,
        upstream=[{"asset_id": k, "asset_type": types.get(k), "distance": len(p) - 1, "path": list(reversed(p))}
                  for k, p in sorted(up.items(), key=lambda x: (len(x[1]), x[0]))],
        downstream=down, traversal_ms=ms)


def _pipeline_out(session: Session, p: Pipeline, latest: dict[str, PipelineRun]) -> PipelineOut:
    stats = session.execute(select(func.count(), func.sum(cast(PipelineRun.status == RunStatus.SUCCESS, Integer)),
                                   func.avg(PipelineRun.duration_ms), func.sum(PipelineRun.input_rows))
                            .where(PipelineRun.pipeline_id == p.id)).one()
    recent = session.scalars(select(PipelineRun.status).where(PipelineRun.pipeline_id == p.id)
                             .order_by(PipelineRun.created_at.desc()).limit(14)).all()
    lr = latest.get(p.id)
    return PipelineOut(**{**PipelineOut.model_validate(p).model_dump(exclude={"last_run", "status"}),
                          "last_run": RunOut.model_validate(lr) if lr else None,
                          "status": lr.status if lr else "UNKNOWN",
                          "total_runs": stats[0] or 0,
                          "success_rate": (stats[1] or 0) / stats[0] if stats[0] else None,
                          "avg_duration_ms": stats[2], "records_processed": stats[3] or 0,
                          "recent_statuses": list(reversed(recent))})


@router.get("/pipelines", response_model=list[PipelineOut], summary="Pipelines with latest run and reliability stats")
def list_pipelines(session: Session = Depends(get_session)):
    latest = latest_runs(session)
    return [_pipeline_out(session, p, latest) for p in session.scalars(select(Pipeline).order_by(Pipeline.order_index))]


@router.get("/pipelines/{pipeline_id}", response_model=PipelineOut)
def get_pipeline(pipeline_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    p = session.get(Pipeline, pipeline_id)
    if p is None:
        raise not_found("pipeline", pipeline_id)
    return _pipeline_out(session, p, latest_runs(session))


@router.get("/pipelines/{pipeline_id}/runs", response_model=Page[RunOut], summary="Paginated run history")
def pipeline_runs(pipeline_id: str = Path(pattern=ID_PATTERN), status: str | None = Query(None),
                  pg: Paging = Depends(paging), session: Session = Depends(get_session)):
    if session.get(Pipeline, pipeline_id) is None:
        raise not_found("pipeline", pipeline_id)
    q = select(PipelineRun).where(PipelineRun.pipeline_id == pipeline_id)
    if status:
        q = q.where(PipelineRun.status == status.upper())
    total = session.scalar(select(func.count()).select_from(q.subquery()))
    items = session.scalars(q.order_by(PipelineRun.created_at.desc()).offset(pg.offset).limit(pg.page_size)).all()
    return Page[RunOut](items=[RunOut.model_validate(r) for r in items], total=total, page=pg.page, page_size=pg.page_size)


@router.get("/runs/{run_id}", response_model=RunDetail, summary="Run detail: logs, check results, incidents, retries")
def get_run(run_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    r = session.get(PipelineRun, run_id)
    if r is None:
        raise not_found("run", run_id)
    logs = session.scalars(select(RunLog).where(RunLog.run_id == run_id).order_by(RunLog.id)).all()
    results = session.execute(select(QualityResult, QualityCheck.check_type, QualityCheck.column_name)
                              .join(QualityCheck, QualityCheck.id == QualityResult.check_id)
                              .where(QualityResult.run_id == run_id).order_by(QualityResult.id)).all()
    incidents = session.scalars(select(Incident.id).where(Incident.run_id == run_id)).all()
    # retry chain in both directions
    chain, root = [], r
    while root.retry_of_run_id:
        root = session.get(PipelineRun, root.retry_of_run_id)
    cur = root
    while cur is not None:
        chain.append(cur)
        cur = session.scalar(select(PipelineRun).where(PipelineRun.retry_of_run_id == cur.id))
    return RunDetail(
        run=RunOut.model_validate(r),
        pipeline=_pipeline_out(session, session.get(Pipeline, r.pipeline_id), latest_runs(session)),
        logs=[RunLogOut.model_validate(entry) for entry in logs],
        quality_results=[QualityResultOut(**QualityResultOut.model_validate(q).model_dump(exclude={"check_type", "column_name"}),
                                          check_type=ct, column_name=cn) for q, ct, cn in results],
        incident_ids=list(incidents),
        retries=[RunOut.model_validate(x) for x in chain] if len(chain) > 1 else [],
    )
