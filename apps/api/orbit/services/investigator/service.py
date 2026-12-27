"""Investigation workflow.

1. Collect context evidence (logs, run history, check trend, remediation feasibility).
2. Apply deterministic diagnostic rules.
3. Hand the request to the AI gateway, which decides deterministically whether a model is
   called at all, redacts and screens the prompt, enforces residency and budget, routes to the
   cheapest local model that fits, and replays identical requests from its cache.
4. If the gateway allows it, request a structured diagnosis from the routed local model.
5. Validate the response against the schema.
6. Verify every cited evidence ID / asset exists (grounding); reject otherwise.
7. Persist the diagnosis with an honest ``engine`` label ("llm" or "rules") and propose
   a remediation chosen by the deterministic recommender — never by the model.
"""

from __future__ import annotations

import logging
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from orbit.config import get_settings
from orbit.models import Asset, Incident, IncidentEvidence, IncidentStatus, Investigation, RemediationPlan
from orbit.services import audit
from orbit.services.ai_gateway.gateway import AIGateway, GatewayRequest
from orbit.services.incidents import InvalidTransition, transition
from orbit.services.investigator.evidence import collect_context, evidence_for_prompt
from orbit.services.investigator.llm import OllamaClient, check_grounding
from orbit.services.investigator.rules import diagnose
from orbit.services.orchestrator import PLATFORM_LOCK
from orbit.services.pipelines import new_id
from orbit.services.remediation import propose, recommend

log = logging.getLogger("orbit.investigator")

INVESTIGABLE = {IncidentStatus.DETECTED, IncidentStatus.REMEDIATION_PROPOSED, IncidentStatus.MANUAL_REVIEW,
                IncidentStatus.FAILED_REMEDIATION}


def investigate(session: Session, incident_id: str, actor: str, use_llm: bool | None = None,
                client: OllamaClient | None = None) -> tuple[Investigation, RemediationPlan | None]:
    with PLATFORM_LOCK:
        inc = session.get(Incident, incident_id)
        if inc is None:
            raise LookupError(f"incident {incident_id} not found")
        if inc.status not in INVESTIGABLE:
            raise InvalidTransition(inc.id, inc.status, IncidentStatus.INVESTIGATING)
        t0 = time.perf_counter()
        transition(session, inc, IncidentStatus.INVESTIGATING, actor, "Investigation started")
        session.commit()

        # 1. evidence
        rec = recommend(session, inc)
        collect_context(session, inc, {"recommended_template": rec.template, "title": rec.title,
                                       "rationale": rec.rationale, **rec.feasibility}, audit.INVESTIGATOR)
        session.flush()
        evidence = session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id)
                                   .order_by(IncidentEvidence.ordinal)).all()
        rec_dict = {"template": rec.template, "title": rec.title, "rationale": rec.rationale}

        # 2. deterministic rules (always)
        rules_dx = diagnose(inc.category, inc.asset_id, evidence, rec_dict)

        engine, model, diagnosis, fallback_reason, grounding = "rules", None, rules_dx, None, {}
        settings = get_settings()
        want_llm = settings.ollama_enabled if use_llm is None else use_llm
        # 3–5. every model call goes through the deterministic AI gateway (policy → route → call)
        gw = AIGateway(session, client=client)
        res = gw.run(GatewayRequest(
            purpose="incident_diagnosis",
            incident={"id": inc.id, "title": inc.title, "category": inc.category, "severity": inc.severity,
                      "asset_id": inc.asset_id},
            evidence=evidence_for_prompt(session, inc), rules_hint=rules_dx.model_dump(mode="json"),
            rules_confidence=rules_dx.confidence, actor=actor, enabled=want_llm, forced=use_llm is True))
        fallback_reason = res.fallback_reason
        if res.llm is not None:
            model = res.llm.model
            if res.llm.diagnosis is not None:
                # 6. grounding (also applied to cache replays: same response, same verdict)
                assets = set(session.scalars(select(Asset.id)))
                grounding = check_grounding(res.llm.diagnosis, {e.label for e in evidence}, assets, inc.category)
                if grounding["valid"]:
                    engine, diagnosis = "llm", res.llm.diagnosis
                else:
                    fallback_reason = ("LLM output rejected by grounding check: "
                                       f"unknown evidence {grounding['unknown_evidence_ids']}, "
                                       f"unknown assets {grounding['unknown_assets']}, "
                                       f"category match={grounding['category_matches_detector']}")
        llm_grounding = grounding or None
        if engine == "rules":
            grounding = {"valid": True, "cited_evidence": diagnosis.supporting_evidence, "unknown_evidence_ids": [],
                         "unknown_assets": [], "category_matches_detector": True, "note": "rule output is grounded by construction"}

        inv = Investigation(id=new_id("inv"), incident_id=inc.id, engine=engine, model=model, status="COMPLETED",
                            result=diagnosis.model_dump(mode="json"), rules_result=rules_dx.model_dump(mode="json"),
                            fallback_reason=fallback_reason, grounding=grounding,
                            latency_ms=(time.perf_counter() - t0) * 1000, initiated_by=actor)
        session.add(inv)
        session.flush()
        decision = gw.finalize(res, engine=engine, investigation_id=inv.id, grounding=llm_grounding)
        audit.record(session, actor=audit.INVESTIGATOR, action="investigation.completed", entity_type="investigation",
                     entity_id=inv.id, incident_id=inc.id,
                     message=(f"Diagnosis by {'LLM (' + str(model) + ')' if engine == 'llm' else 'deterministic rules'}"
                              + (f" — fallback: {fallback_reason}" if engine == "rules" and fallback_reason else "")),
                     payload={"engine": engine, "confidence": diagnosis.confidence, "ai_decision_id": decision.id})

        # 7. remediation proposal (deterministic)
        plan = propose(session, inc, rec, inv.id, audit.INVESTIGATOR)
        if plan:
            transition(session, inc, IncidentStatus.REMEDIATION_PROPOSED, audit.INVESTIGATOR, f"Proposed {plan.template}")
        else:
            transition(session, inc, IncidentStatus.MANUAL_REVIEW, audit.INVESTIGATOR, rec.rationale)
        session.commit()
        return inv, plan
