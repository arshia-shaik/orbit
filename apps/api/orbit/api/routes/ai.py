"""AI governance: the gateway policy, the decision ledger, a summary and a side-effect-free dry run."""

from __future__ import annotations

from datetime import UTC, datetime, time

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from orbit.api.deps import ID_PATTERN, Paging, not_found, paging
from orbit.api.schemas import AIDecisionOut, DryRunOut, DryRunRequest, Page
from orbit.config import get_settings
from orbit.db import get_session
from orbit.models import AIDecision, AIResponseCache, Incident, IncidentEvidence
from orbit.services.ai_gateway.gateway import AIGateway, GatewayRequest, tokens_used_today
from orbit.services.ai_gateway.guards import INJECTION_PATTERNS
from orbit.services.ai_gateway.policy import load_policy, policy_path
from orbit.services.investigator.evidence import evidence_for_prompt
from orbit.services.investigator.rules import diagnose
from orbit.services.remediation import recommend

router = APIRouter(prefix="/api/ai", tags=["ai-governance"])
OUTCOMES = ("CALLED", "CACHE_HIT", "SKIPPED", "DENIED", "FAILED")


@router.get("/policy", summary="The active AI gateway policy and model registry")
def policy():
    p = load_policy()
    s = get_settings()
    return {
        "name": p.name, "version": p.version, "sha256": p.sha256,
        "path": policy_path().relative_to(s.pipelines_dir.parent).as_posix(),
        "need": p.need.model_dump(), "redaction": p.redaction.model_dump(), "injection": p.injection.model_dump(),
        "injection_patterns": sorted(INJECTION_PATTERNS), "residency": p.residency.model_dump(),
        "budget": p.budget.model_dump(), "reproducibility": p.reproducibility.model_dump(),
        "routing": p.routing.model_dump(),
        "models": [{**m.model_dump(), "allowed": p.residency_verdict(m)[0], "verdict": p.residency_verdict(m)[1]}
                   for m in p.models],
        "llm_enabled": s.ollama_enabled,
    }


@router.get("/summary", summary="Governance totals computed from the decision ledger")
def summary(session: Session = Depends(get_session)):
    p = load_policy()
    by_outcome = dict(session.execute(select(AIDecision.outcome, func.count()).group_by(AIDecision.outcome)).all())
    total = sum(by_outcome.values())
    agg = session.execute(select(
        func.coalesce(func.sum(AIDecision.cost_usd), 0.0),
        func.coalesce(func.sum(AIDecision.reference_cost_usd), 0.0),
        func.coalesce(func.sum(AIDecision.input_tokens + AIDecision.output_tokens), 0),
    ).where(AIDecision.outcome.in_(("CALLED", "CACHE_HIT")))).one()
    redacted = injection = 0
    for red, inj in session.execute(select(AIDecision.redactions, AIDecision.injection)):
        redacted += sum((red or {}).values())
        injection += 1 if inj else 0
    start = datetime.combine(datetime.now(UTC).date(), time.min, tzinfo=UTC)
    return {
        "decisions": total,
        "by_outcome": {o: by_outcome.get(o, 0) for o in OUTCOMES},
        "model_calls": by_outcome.get("CALLED", 0),
        "calls_avoided": by_outcome.get("SKIPPED", 0) + by_outcome.get("DENIED", 0) + by_outcome.get("CACHE_HIT", 0),
        "values_redacted": redacted,
        "injection_flags": injection,
        "spend_usd": round(float(agg[0]), 6),
        "reference_spend_usd": round(float(agg[1]), 6),
        "tokens_governed": int(agg[2]),
        "tokens_today": tokens_used_today(session),
        "daily_token_budget": p.budget.daily_token_budget,
        "decisions_today": session.scalar(select(func.count()).where(AIDecision.created_at >= start)) or 0,
        "cached_responses": session.scalar(select(func.count()).select_from(AIResponseCache)) or 0,
        "policy_version": p.version,
        "policy_sha256": p.sha256,
    }


@router.get("/decisions", response_model=Page[AIDecisionOut], summary="AI decision ledger (newest first)")
def decisions(incident_id: str | None = Query(None, pattern=ID_PATTERN), outcome: str | None = Query(None),
              pg: Paging = Depends(paging), session: Session = Depends(get_session)):
    q = select(AIDecision)
    if incident_id:
        q = q.where(AIDecision.incident_id == incident_id)
    if outcome:
        q = q.where(AIDecision.outcome == outcome.upper())
    total = session.scalar(select(func.count()).select_from(q.subquery()))
    items = session.scalars(q.order_by(AIDecision.created_at.desc(), AIDecision.id).offset(pg.offset).limit(pg.page_size)).all()
    return Page[AIDecisionOut](items=[AIDecisionOut.model_validate(d) for d in items], total=total, page=pg.page,
                               page_size=pg.page_size)


@router.get("/decisions/{decision_id}", response_model=AIDecisionOut, summary="One decision with its full step trace")
def decision(decision_id: str = Path(pattern=ID_PATTERN), session: Session = Depends(get_session)):
    d = session.get(AIDecision, decision_id)
    if d is None:
        raise not_found("AI decision", decision_id)
    return AIDecisionOut.model_validate(d)


@router.post("/dry-run", response_model=DryRunOut,
             summary="Evaluate the policy for an incident without calling a model or writing anything")
def dry_run(body: DryRunRequest, session: Session = Depends(get_session)):
    inc = session.get(Incident, body.incident_id)
    if inc is None:
        raise not_found("incident", body.incident_id)
    try:
        evidence = session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id)
                                   .order_by(IncidentEvidence.ordinal)).all()
        rec = recommend(session, inc)
        rules_dx = diagnose(inc.category, inc.asset_id, evidence,
                            {"template": rec.template, "title": rec.title, "rationale": rec.rationale})
        res = AIGateway(session).run(GatewayRequest(
            purpose="incident_diagnosis",
            incident={"id": inc.id, "title": inc.title, "category": inc.category, "severity": inc.severity,
                      "asset_id": inc.asset_id},
            evidence=evidence_for_prompt(session, inc), rules_hint=rules_dx.model_dump(mode="json"),
            rules_confidence=rules_dx.confidence, actor="user:dry-run", enabled=get_settings().ollama_enabled),
            dry_run=True)
        out = AIDecisionOut.model_validate(res.decision)
    finally:
        session.rollback()  # a dry run never persists anything
    return DryRunOut(outcome=out.outcome, would_use_model=out.outcome in ("CALLED", "CACHE_HIT"), decision=out)
