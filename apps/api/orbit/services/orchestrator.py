"""Platform orchestration: one *cycle* = ingest every source, then rebuild every model.

A single re-entrant lock serialises everything that writes to the sandbox (cycles,
remediation execution, reset). This is deliberately simple: the sandbox is a
single-writer system, and serialising writers removes a whole class of races.
"""

from __future__ import annotations

import logging
import shutil
import threading
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from orbit.config import get_settings
from orbit.db import Base
from orbit.models import Incident, PipelineRun, RunTrigger, WorkspaceState, utcnow
from orbit.services import audit
from orbit.services.catalog import TRANSFORMS, seed_catalog
from orbit.services.contracts import INGESTION_ORDER
from orbit.services.generator import Profile, build_baseline
from orbit.services.pipelines import run_ingestion, run_transform
from orbit.services.workspace import Workspace

log = logging.getLogger("orbit.orchestrator")

PLATFORM_LOCK = threading.RLock()
WORKSPACE_ID = "sandbox"
CATALOG_TABLES = {"assets", "lineage_edges", "pipelines", "quality_checks"}


def profile() -> Profile:
    s = get_settings()
    return Profile(seed=s.seed, n_customers=s.n_customers, n_products=s.n_products, n_orders=s.n_orders,
                   history_days=s.history_days, start_date=s.start_date)


def workspace_state(session: Session) -> WorkspaceState | None:
    return session.get(WorkspaceState, WORKSPACE_ID)


def run_cycle(session: Session, as_of: date, trigger: RunTrigger, simulation_id: str | None = None,
              sources: list[str] | None = None, ws: Workspace | None = None) -> dict:
    """Ingest all (or selected) sources for business date ``as_of`` and rebuild all models."""
    ws = ws or Workspace()
    p = profile()
    with PLATFORM_LOCK:
        runs: list[PipelineRun] = []
        incident_ids_before = set(session.scalars(select(Incident.id)))
        for source in sources or INGESTION_ORDER:
            runs += run_ingestion(session, ws, source, as_of, trigger, simulation_id, p)
        for t in TRANSFORMS:
            runs.append(run_transform(session, ws, t, trigger, as_of, simulation_id))
        state = workspace_state(session)
        if state is not None:
            state.business_date = max(state.business_date, as_of)
            state.last_sync_at = utcnow()
        session.commit()
        new_incidents = [i for i in session.scalars(select(Incident.id)) if i not in incident_ids_before]
        return {
            "business_date": as_of.isoformat(),
            "runs": [{"id": r.id, "pipeline_id": r.pipeline_id, "status": r.status, "batch_id": r.batch_id}
                     for r in runs],
            "incident_ids": sorted(new_incidents),
        }


def clear_operational_state(session: Session) -> None:
    for table in reversed(Base.metadata.sorted_tables):
        if table.name not in CATALOG_TABLES:
            session.execute(table.delete())
    session.flush()


def reset_and_bootstrap(session: Session, actor: str = audit.SYSTEM) -> dict:
    """Restore the known-good state: verified baseline → fresh sandbox → replay history.

    The canonical baseline is generated once (deterministically) and only ever read.
    """
    s = get_settings()
    p = profile()
    with PLATFORM_LOCK:
        manifest = build_baseline(p, s.baseline_dir)
        ws = Workspace()
        clear_operational_state(session)
        seed_catalog(session)
        from orbit.models import Asset

        for a in session.scalars(select(Asset)):
            a.row_count, a.last_materialized_at = None, None
        # remove stale isolated remediation copies too
        if (ws.root / "remediation").exists():
            shutil.rmtree(ws.root / "remediation")
        ws.reset_from_baseline(s.baseline_dir)
        session.add(WorkspaceState(id=WORKSPACE_ID, business_date=p.start, baseline_fingerprint=p.fingerprint(),
                                   last_reset_at=utcnow()))
        session.commit()
        audit.record(session, actor=actor, action="workspace.reset", entity_type="workspace", entity_id=WORKSPACE_ID,
                     message=f"Sandbox restored from verified baseline ({len(manifest['batches'])} batches)",
                     payload={"baseline_fingerprint": p.fingerprint()})
        session.commit()
        for day in range(1, p.history_days + 1):
            run_cycle(session, p.business_date(day), RunTrigger.BOOTSTRAP, ws=ws)
        audit.record(session, actor=actor, action="workspace.bootstrapped", entity_type="workspace",
                     entity_id=WORKSPACE_ID,
                     message=f"Replayed {p.history_days} days of healthy history "
                             f"({p.business_date(1).isoformat()} → {p.business_date(p.history_days).isoformat()})")
        session.commit()
        return {"baseline_fingerprint": p.fingerprint(), "business_date": p.business_date(p.history_days).isoformat(),
                "batches": len(manifest["batches"])}


def next_business_date(session: Session) -> date:
    state = workspace_state(session)
    return (state.business_date if state else profile().start) + timedelta(days=1)
