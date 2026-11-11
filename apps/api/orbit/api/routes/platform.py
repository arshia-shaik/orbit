"""Health, overview, settings, audit, live events, simulations and demo reset."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from orbit import __version__
from orbit.api.deps import ID_PATTERN, ApiError, Paging, actor, not_found, paging, require_writable
from orbit.api.schemas import (
    AuditOut,
    IncidentOut,
    Page,
    ScenarioOut,
    SimulationDetail,
    SimulationOut,
    SimulationRequest,
)
from orbit.config import get_settings
from orbit.db import get_session, session_factory
from orbit.models import AuditEvent, Incident, SimulationRun, SimulationStatus
from orbit.services.contracts import contracts
from orbit.services.investigator.llm import llm_status
from orbit.services.metrics import RANGES, overview
from orbit.services.orchestrator import PLATFORM_LOCK, profile, reset_and_bootstrap, workspace_state
from orbit.services.simulator import SCENARIOS, SimulationError, start_simulation
from orbit.services.workspace import verify_baseline

router = APIRouter(prefix="/api", tags=["platform"])
STREAM_LIFETIME_S = 45.0


@router.get("/health", summary="Liveness + dependency status")
def health(session: Session = Depends(get_session)):
    s = get_settings()
    db_ok = True
    try:
        session.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 — reported in the response
        db_ok = False
    try:
        verify_baseline(s.baseline_dir)
        baseline = "verified"
    except Exception as exc:  # noqa: BLE001
        baseline = f"unavailable: {exc}"
    llm_ok, llm_reason = llm_status()
    state = workspace_state(session)
    return {
        "status": "ok" if db_ok else "degraded",
        "version": __version__,
        "database": "ok" if db_ok else "error",
        "baseline": baseline,
        "llm": {"available": llm_ok, "model": s.ollama_model, "detail": llm_reason},
        "read_only": s.read_only,
        "workspace": {"business_date": state.business_date.isoformat() if state else None,
                      "last_sync_at": state.last_sync_at.isoformat() if state and state.last_sync_at else None,
                      "initialised": state is not None},
        "busy": _busy(),
    }


def _busy() -> bool:
    got = PLATFORM_LOCK.acquire(blocking=False)
    if got:
        PLATFORM_LOCK.release()
    return not got


@router.get("/overview", summary="Mission Control KPIs and chart series")
def get_overview(range: str = Query("14d", pattern="^(7d|14d|30d|all)$"), session: Session = Depends(get_session)):
    data = overview(session, range)
    data["recent_incidents"] = [IncidentOut(**IncidentOut.model_validate(i).model_dump(exclude={"impacted_count"}),
                                            impacted_count=len(i.impact.get("downstream", [])))
                                for i in data["recent_incidents"]]
    data["available_ranges"] = list(RANGES)
    return data


@router.get("/settings", summary="Non-secret runtime configuration")
def get_runtime_settings():
    s = get_settings()
    p = profile()
    return {
        "environment": s.env, "read_only": s.read_only,
        "profile": {"seed": p.seed, "customers": p.n_customers, "products": p.n_products, "orders": p.n_orders,
                    "history_days": p.history_days, "start_date": p.start_date, "fingerprint": p.fingerprint()},
        "llm": {"enabled": s.ollama_enabled, "url": s.ollama_url, "model": s.ollama_model},
        "contracts": [{"name": c.name, "version": c.version, "owner": c.owner, "cadence": c.cadence,
                       "columns": len(c.columns), "primary_key": c.primary_key} for c in contracts().values()],
        "max_run_retries": s.max_run_retries,
    }


@router.get("/audit", response_model=Page[AuditOut], summary="Audit trail (append-only)")
def audit_log(incident_id: str | None = Query(None), simulation_id: str | None = Query(None),
              actor_prefix: str | None = Query(None, alias="actor"), pg: Paging = Depends(paging),
              session: Session = Depends(get_session)):
    q = select(AuditEvent)
    if incident_id:
        q = q.where(AuditEvent.incident_id == incident_id)
    if simulation_id:
        q = q.where(AuditEvent.simulation_id == simulation_id)
    if actor_prefix:
        q = q.where(AuditEvent.actor.startswith(actor_prefix))
    total = session.scalar(select(func.count()).select_from(q.subquery()))
    items = session.scalars(q.order_by(AuditEvent.id.desc()).offset(pg.offset).limit(pg.page_size)).all()
    return Page[AuditOut](items=[AuditOut.model_validate(a) for a in items], total=total, page=pg.page,
                          page_size=pg.page_size)


@router.get("/events", summary="Server-sent events stream of audit events",
            response_description="text/event-stream; each event is an AuditOut JSON payload")
async def events(request: Request, after: int | None = Query(None, ge=0)):
    last_event_id = request.headers.get("last-event-id")
    cursor = after if after is not None else (int(last_event_id) if last_event_id and last_event_id.isdigit() else None)

    def fetch(cur: int | None) -> tuple[int, list[dict]]:
        with session_factory()() as s:
            if cur is None:
                return s.scalar(select(func.max(AuditEvent.id))) or 0, []
            rows = s.scalars(select(AuditEvent).where(AuditEvent.id > cur).order_by(AuditEvent.id).limit(200)).all()
            out = [AuditOut.model_validate(r).model_dump(mode="json") for r in rows]
            return (rows[-1].id if rows else cur), out

    async def stream() -> AsyncIterator[str]:
        # Streams are capped at STREAM_LIFETIME_S: EventSource reconnects automatically and resumes
        # from Last-Event-ID, so nothing is lost — and no connection can pin a worker forever
        # (which would otherwise block graceful shutdown / reload).
        nonlocal cursor
        yield "retry: 1500\n\n"
        idle = 0
        deadline = asyncio.get_running_loop().time() + STREAM_LIFETIME_S
        while asyncio.get_running_loop().time() < deadline:
            if await request.is_disconnected():
                break
            cursor, batch = await asyncio.to_thread(fetch, cursor)
            for ev in batch:
                yield f"id: {ev['id']}\nevent: audit\ndata: {json.dumps(ev)}\n\n"
            idle = 0 if batch else idle + 1
            if idle and idle % 15 == 0:
                yield ": keep-alive\n\n"
            await asyncio.sleep(0.75)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# --------------------------------------------------------------------------- simulations
@router.get("/simulations/scenarios", response_model=list[ScenarioOut], tags=["chaos"])
def scenarios():
    return [ScenarioOut(key=s.key, title=s.title, description=s.description, target=s.target,
                        expected_category=s.expected_category, intensity_help=s.intensity_help)
            for s in SCENARIOS.values()]


@router.post("/simulations", response_model=SimulationOut, status_code=202, tags=["chaos"],
             dependencies=[Depends(require_writable)],
             responses={409: {"description": "Another simulation or platform job is running"}},
             summary="Inject a controlled fault into the sandbox and run a platform cycle (async)")
def create_simulation(body: SimulationRequest, who: str = Depends(actor), session: Session = Depends(get_session)):
    if body.scenario not in SCENARIOS:
        raise ApiError(422, "unknown_scenario", f"unknown scenario '{body.scenario}'", {"valid": list(SCENARIOS)})
    if workspace_state(session) is None:
        raise ApiError(409, "not_initialised", "Sandbox not initialised; POST /api/demo/reset first")
    active = session.scalar(select(func.count()).where(
        SimulationRun.status.in_([SimulationStatus.PENDING, SimulationStatus.RUNNING])))
    if active or _busy():
        raise ApiError(409, "busy", "A simulation or platform job is already running; wait for it to finish")
    try:
        sim_id = start_simulation(session, body.scenario, body.intensity, who, seed=body.seed)
    except SimulationError as exc:
        raise ApiError(422, "invalid_simulation", str(exc)) from exc
    session.expire_all()
    return SimulationOut.model_validate(session.get(SimulationRun, sim_id))


@router.get("/simulations", response_model=Page[SimulationOut], tags=["chaos"])
def list_simulations(pg: Paging = Depends(paging), session: Session = Depends(get_session)):
    total = session.scalar(select(func.count(SimulationRun.id)))
    items = session.scalars(select(SimulationRun).order_by(SimulationRun.created_at.desc())
                            .offset(pg.offset).limit(pg.page_size)).all()
    return Page[SimulationOut](items=[SimulationOut.model_validate(s) for s in items], total=total, page=pg.page,
                               page_size=pg.page_size)


@router.get("/simulations/{sim_id}", response_model=SimulationDetail, tags=["chaos"])
def get_simulation(sim_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    sim = session.get(SimulationRun, sim_id)
    if sim is None:
        raise not_found("simulation", sim_id)
    events = session.scalars(select(AuditEvent).where(AuditEvent.simulation_id == sim_id).order_by(AuditEvent.id)).all()
    incs = session.scalars(select(Incident).where(Incident.simulation_id == sim_id).order_by(Incident.seq)).all()
    return SimulationDetail(
        simulation=SimulationOut.model_validate(sim), events=[AuditOut.model_validate(e) for e in events],
        incidents=[IncidentOut(**IncidentOut.model_validate(i).model_dump(exclude={"impacted_count"}),
                               impacted_count=len(i.impact.get("downstream", []))) for i in incs])


@router.post("/demo/reset", tags=["chaos"], dependencies=[Depends(require_writable)],
             summary="Restore the sandbox from the verified baseline and replay healthy history")
def demo_reset(who: str = Depends(actor), session: Session = Depends(get_session)):
    if _busy():
        raise ApiError(409, "busy", "A platform job is running; try again when it finishes")
    return reset_and_bootstrap(session, actor=who)
