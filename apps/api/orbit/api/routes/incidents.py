"""Incidents, investigations and remediation plans.

Every mutating endpoint delegates to a service that validates the incident state
machine server-side; illegal requests return 409 ``invalid_transition`` /
``remediation_conflict`` and change nothing.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Header, Path, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from orbit.api.deps import ID_PATTERN, ApiError, Paging, actor, not_found, paging, require_writable
from orbit.api.schemas import (
    ApproveRequest,
    AuditOut,
    EvidenceOut,
    ExecuteResponse,
    ExecutionOut,
    IncidentDetail,
    IncidentOut,
    InvestigateRequest,
    InvestigateResponse,
    InvestigationOut,
    Page,
    PlanOut,
    QualityResultOut,
    RejectRequest,
    ResolveRequest,
    RunOut,
)
from orbit.db import get_session
from orbit.models import (
    AuditEvent,
    Incident,
    IncidentEvidence,
    IncidentStatus,
    Investigation,
    PipelineRun,
    PlanStatus,
    QualityCheck,
    QualityResult,
    RemediationExecution,
    RemediationPlan,
)
from orbit.services import remediation as rem
from orbit.services.incidents import InvalidTransition, transition
from orbit.services.investigator.service import INVESTIGABLE, investigate
from orbit.services.lineage import OPEN_STATUSES

router = APIRouter(prefix="/api", tags=["incidents"])


def _inc_out(i: Incident) -> IncidentOut:
    return IncidentOut(**IncidentOut.model_validate(i).model_dump(exclude={"impacted_count"}),
                       impacted_count=len(i.impact.get("downstream", [])))


def _plan_out(session: Session, p: RemediationPlan) -> PlanOut:
    ex = session.scalar(select(RemediationExecution).where(RemediationExecution.plan_id == p.id))
    return PlanOut(**PlanOut.model_validate(p).model_dump(exclude={"execution"}),
                   execution=ExecutionOut.model_validate(ex) if ex else None)


def allowed_actions(session: Session, inc: Incident) -> list[str]:
    """Server-computed affordances so the UI never offers an action the backend would refuse."""
    acts: list[str] = []
    if inc.status in INVESTIGABLE:
        acts.append("investigate")
    plan = session.scalar(select(RemediationPlan).where(RemediationPlan.incident_id == inc.id)
                          .order_by(RemediationPlan.created_at.desc()).limit(1))
    if plan:
        if plan.status == PlanStatus.PROPOSED and inc.status == IncidentStatus.REMEDIATION_PROPOSED:
            acts += ["validate", "reject"]
        if plan.status == PlanStatus.VALIDATED and inc.status == IncidentStatus.AWAITING_APPROVAL:
            acts += ["approve", "reject"]
        if plan.status == PlanStatus.APPROVED:
            acts.append("execute")
    if inc.status == IncidentStatus.MANUAL_REVIEW:
        acts.append("resolve")
    return acts


@router.get("/incidents", response_model=Page[IncidentOut], summary="Incidents (filterable, paginated)")
def list_incidents(status: str | None = Query(None, description="Comma-separated statuses"),
                   severity: str | None = Query(None), category: str | None = Query(None),
                   asset_id: str | None = Query(None), open_only: bool = Query(False, alias="open"),
                   pg: Paging = Depends(paging), session: Session = Depends(get_session)):
    q = select(Incident)
    if status:
        q = q.where(Incident.status.in_([s.strip().upper() for s in status.split(",")]))
    if open_only:
        q = q.where(Incident.status.in_(OPEN_STATUSES))
    if severity:
        q = q.where(Incident.severity.in_([s.strip().upper() for s in severity.split(",")]))
    if category:
        q = q.where(Incident.category == category.upper())
    if asset_id:
        q = q.where(Incident.asset_id == asset_id)
    total = session.scalar(select(func.count()).select_from(q.subquery()))
    items = session.scalars(q.order_by(Incident.seq.desc()).offset(pg.offset).limit(pg.page_size)).all()
    return Page[IncidentOut](items=[_inc_out(i) for i in items], total=total, page=pg.page, page_size=pg.page_size)


@router.get("/incidents/{incident_id}", response_model=IncidentDetail, summary="Full investigation workbench payload")
def get_incident(incident_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    inc = session.get(Incident, incident_id)
    if inc is None:
        raise not_found("incident", incident_id)
    return _detail(session, inc)


def _detail(session: Session, inc: Incident) -> IncidentDetail:
    evidence = session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id)
                               .order_by(IncidentEvidence.ordinal)).all()
    invs = session.scalars(select(Investigation).where(Investigation.incident_id == inc.id)
                           .order_by(Investigation.created_at.desc())).all()
    plans = session.scalars(select(RemediationPlan).where(RemediationPlan.incident_id == inc.id)
                            .order_by(RemediationPlan.created_at.desc())).all()
    timeline = session.scalars(select(AuditEvent).where(AuditEvent.incident_id == inc.id).order_by(AuditEvent.id)).all()
    run = session.get(PipelineRun, inc.run_id)
    results = session.execute(select(QualityResult, QualityCheck.check_type, QualityCheck.column_name)
                              .join(QualityCheck, QualityCheck.id == QualityResult.check_id)
                              .where(QualityResult.run_id == inc.run_id)).all()
    return IncidentDetail(
        incident=_inc_out(inc), impact=inc.impact,
        evidence=[EvidenceOut.model_validate(e) for e in evidence],
        investigations=[InvestigationOut.model_validate(i) for i in invs],
        plans=[_plan_out(session, p) for p in plans],
        timeline=[AuditOut.model_validate(t) for t in timeline],
        run=RunOut.model_validate(run) if run else None,
        quality_results=[QualityResultOut(**QualityResultOut.model_validate(q).model_dump(exclude={"check_type", "column_name"}),
                                          check_type=ct, column_name=cn) for q, ct, cn in results],
        allowed_actions=allowed_actions(session, inc),
    )


@router.post("/incidents/{incident_id}/investigate", response_model=InvestigateResponse,
             dependencies=[Depends(require_writable)],
             responses={409: {"description": "Incident is not in an investigable state"}},
             summary="Collect evidence, diagnose (LLM if available, else rules) and propose a remediation")
def investigate_incident(incident_id: str = Path(pattern=ID_PATTERN), body: InvestigateRequest = Body(default=None),
                         who: str = Depends(actor), session: Session = Depends(get_session)):
    if session.get(Incident, incident_id) is None:
        raise not_found("incident", incident_id)
    try:
        inv, plan = investigate(session, incident_id, who, use_llm=body.use_llm if body else None)
    except InvalidTransition as exc:
        raise ApiError(409, "invalid_transition", str(exc), {"current": exc.current, "target": exc.target}) from exc
    session.expire_all()
    return InvestigateResponse(investigation=InvestigationOut.model_validate(inv),
                               plan=_plan_out(session, plan) if plan else None,
                               incident_status=session.get(Incident, incident_id).status)


@router.post("/incidents/{incident_id}/resolve", response_model=IncidentOut, dependencies=[Depends(require_writable)],
             summary="Close an incident under MANUAL_REVIEW with a human resolution note")
def resolve_manually(body: ResolveRequest, incident_id: str = Path(pattern=ID_PATTERN), who: str = Depends(actor),
                     session: Session = Depends(get_session)):
    inc = session.get(Incident, incident_id)
    if inc is None:
        raise not_found("incident", incident_id)
    if inc.status != IncidentStatus.MANUAL_REVIEW:
        raise ApiError(409, "invalid_transition", f"only MANUAL_REVIEW incidents can be resolved manually (is {inc.status})")
    inc.resolution_note = f"Manually resolved by {who}: {body.note}"
    transition(session, inc, IncidentStatus.RESOLVED, who, inc.resolution_note)
    session.commit()
    return _inc_out(inc)


# --------------------------------------------------------------------------- remediation
def _guard(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except LookupError as exc:
        raise ApiError(404, "not_found", str(exc)) from exc
    except rem.RemediationError as exc:
        raise ApiError(409, "remediation_conflict", str(exc)) from exc
    except InvalidTransition as exc:
        raise ApiError(409, "invalid_transition", str(exc), {"current": exc.current, "target": exc.target}) from exc


@router.get("/remediations/{plan_id}", response_model=PlanOut)
def get_plan(plan_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    p = session.get(RemediationPlan, plan_id)
    if p is None:
        raise not_found("remediation plan", plan_id)
    return _plan_out(session, p)


@router.post("/remediations/{plan_id}/validate", response_model=PlanOut, dependencies=[Depends(require_writable)],
             summary="Run the plan on an isolated copy and re-execute every contract check")
def validate_plan(plan_id: str = Path(pattern=ID_PATTERN), who: str = Depends(actor),
                  session: Session = Depends(get_session)):
    plan = _guard(rem.validate, session, plan_id, who)
    return _plan_out(session, plan)


@router.post("/remediations/{plan_id}/approve", response_model=PlanOut, dependencies=[Depends(require_writable)],
             summary="Human approval gate (requires a VALIDATED plan with unchanged inputs)")
def approve_plan(plan_id: str = Path(pattern=ID_PATTERN), body: ApproveRequest = Body(default=None),
                 who: str = Depends(actor), session: Session = Depends(get_session)):
    plan = _guard(rem.approve, session, plan_id, who, body.comment if body else None)
    return _plan_out(session, plan)


@router.post("/remediations/{plan_id}/reject", response_model=PlanOut, dependencies=[Depends(require_writable)])
def reject_plan(body: RejectRequest, plan_id: str = Path(pattern=ID_PATTERN), who: str = Depends(actor),
                session: Session = Depends(get_session)):
    plan = _guard(rem.reject, session, plan_id, who, body.reason)
    return _plan_out(session, plan)


@router.post("/remediations/{plan_id}/execute", response_model=ExecuteResponse, dependencies=[Depends(require_writable)],
             summary="Apply an APPROVED plan, replay downstream models and verify (idempotent)")
def execute_plan(plan_id: str = Path(pattern=ID_PATTERN), who: str = Depends(actor),
                 idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=128),
                 session: Session = Depends(get_session)):
    ex, replayed = _guard(rem.execute, session, plan_id, who, idempotency_key)
    session.expire_all()
    plan = session.get(RemediationPlan, plan_id)
    return ExecuteResponse(execution=ExecutionOut.model_validate(session.get(RemediationExecution, ex.id)),
                           replayed=replayed, incident_status=session.get(Incident, plan.incident_id).status)
