"""Mission Control metrics. Every number is an aggregate over persisted records.

Time axis: charts use the sandbox *business date* (the logical date a batch belongs to),
because simulated days are processed seconds apart in wall-clock time.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from orbit.models import Asset, Incident, Pipeline, PipelineRun, QualityResult, RunStatus
from orbit.services.lineage import OPEN_STATUSES, classify_assets
from orbit.services.orchestrator import workspace_state

RANGES = {"7d": 7, "14d": 14, "30d": 30, "all": None}


def _since(session: Session, rng: str) -> date | None:
    days = RANGES.get(rng)
    state = workspace_state(session)
    if days is None or state is None:
        return None
    return state.business_date - timedelta(days=days - 1)


def overview(session: Session, rng: str = "14d") -> dict[str, Any]:
    since = _since(session, rng)
    state = workspace_state(session)

    run_q = select(PipelineRun)
    if since:
        run_q = run_q.where(PipelineRun.business_date >= since)
    runs = session.scalars(run_q).all()
    run_date = {r.id: r.business_date for r in runs}

    res_q = select(QualityResult.run_id, QualityResult.passed, QualityResult.duration_ms)
    results = [r for r in session.execute(res_q).all() if r.run_id in run_date]

    inc_q = select(Incident)
    if since:
        inc_q = inc_q.where(Incident.business_date >= since)
    incidents = session.scalars(inc_q).all()
    open_all = session.scalars(select(Incident).where(Incident.status.in_(OPEN_STATUSES))).all()

    pipelines = session.scalars(select(Pipeline).order_by(Pipeline.order_index)).all()
    latest = _latest_runs(session)
    healthy_pipelines = sum(1 for p in pipelines if latest.get(p.id) and latest[p.id].status == RunStatus.SUCCESS)

    lat = [i.detection_latency_ms for i in incidents if i.detection_latency_ms is not None]
    passed = sum(1 for r in results if r.passed)

    # ---- series by business date
    by_day: dict[date, dict[str, Any]] = defaultdict(lambda: {"success": 0, "failed": 0, "rows": 0, "checks": 0,
                                                             "checks_passed": 0, "durations": []})
    for r in runs:
        if r.business_date is None:
            continue
        d = by_day[r.business_date]
        if r.status == RunStatus.SUCCESS:
            d["success"] += 1
        elif r.status == RunStatus.FAILED:
            d["failed"] += 1
        if r.pipeline_id.startswith("ingest_"):
            d["rows"] += r.input_rows
        if r.duration_ms is not None:
            d["durations"].append(r.duration_ms)
    for r in results:
        d = by_day[run_date[r.run_id]] if run_date.get(r.run_id) else None
        if d is not None:
            d["checks"] += 1
            d["checks_passed"] += int(r.passed)
    sev_by_day: dict[date, Counter] = defaultdict(Counter)
    for i in incidents:
        if i.business_date:
            sev_by_day[i.business_date][i.severity] += 1
    days = sorted(set(by_day) | set(sev_by_day))
    timeline = [{
        "business_date": d.isoformat(),
        "runs_success": by_day[d]["success"],
        "runs_failed": by_day[d]["failed"],
        "records_ingested": by_day[d]["rows"],
        "quality_pass_rate": (by_day[d]["checks_passed"] / by_day[d]["checks"]) if by_day[d]["checks"] else None,
        "checks_executed": by_day[d]["checks"],
        "avg_run_ms": (sum(by_day[d]["durations"]) / len(by_day[d]["durations"])) if by_day[d]["durations"] else None,
        **{f"incidents_{s.lower()}": sev_by_day[d][s] for s in ("LOW", "MEDIUM", "HIGH", "CRITICAL")},
    } for d in days]

    # ---- per pipeline duration
    dur: dict[str, list[float]] = defaultdict(list)
    for r in runs:
        if r.duration_ms is not None and r.status in (RunStatus.SUCCESS, RunStatus.FAILED):
            dur[r.pipeline_id].append(r.duration_ms)
    durations = []
    for p in pipelines:
        xs = sorted(dur.get(p.id, []))
        if xs:
            durations.append({"pipeline_id": p.id, "kind": p.kind, "avg_ms": sum(xs) / len(xs),
                              "p95_ms": xs[min(len(xs) - 1, int(round(0.95 * (len(xs) - 1))))], "runs": len(xs)})

    health = classify_assets(session)
    dist = Counter(h["status"] for h in health.values())
    sev = Counter(i.severity for i in incidents)
    cat = Counter(i.category for i in incidents)
    open_sev = Counter(i.severity for i in open_all)

    recent = session.scalars(select(Incident).order_by(Incident.detected_at.desc()).limit(8)).all()

    return {
        "range": rng,
        "since": since.isoformat() if since else None,
        "business_date": state.business_date.isoformat() if state else None,
        "last_sync_at": state.last_sync_at.isoformat() if state and state.last_sync_at else None,
        "kpis": {
            "monitored_assets": session.scalar(select(func.count(Asset.id))) or 0,
            "healthy_pipelines": healthy_pipelines,
            "total_pipelines": len(pipelines),
            "active_incidents": len(open_all),
            "active_by_severity": {s: open_sev.get(s, 0) for s in ("CRITICAL", "HIGH", "MEDIUM", "LOW")},
            "quality_pass_rate": (passed / len(results)) if results else None,
            "checks_executed": len(results),
            "avg_detection_latency_ms": (sum(lat) / len(lat)) if lat else None,
            "detection_samples": len(lat),
            "failed_runs": sum(1 for r in runs if r.status == RunStatus.FAILED),
            "total_runs": len(runs),
            "records_ingested": sum(r.input_rows for r in runs if r.pipeline_id.startswith("ingest_")),
        },
        "timeline": timeline,
        "incidents_by_severity": [{"severity": s, "count": sev.get(s, 0)} for s in ("CRITICAL", "HIGH", "MEDIUM", "LOW")],
        "incidents_by_category": [{"category": c, "count": n} for c, n in cat.most_common()],
        "pipeline_durations": durations,
        "asset_health": [{"status": s, "count": dist.get(s, 0)}
                         for s in ("HEALTHY", "POTENTIALLY_IMPACTED", "FAILED", "UNKNOWN")],
        "recent_incidents": recent,
    }


def _latest_runs(session: Session) -> dict[str, PipelineRun]:
    sub = (select(PipelineRun.pipeline_id, func.max(PipelineRun.created_at).label("m"))
           .group_by(PipelineRun.pipeline_id).subquery())
    rows = session.scalars(select(PipelineRun).join(
        sub, (PipelineRun.pipeline_id == sub.c.pipeline_id) & (PipelineRun.created_at == sub.c.m))).all()
    return {r.pipeline_id: r for r in rows}


def latest_runs(session: Session) -> dict[str, PipelineRun]:
    return _latest_runs(session)
