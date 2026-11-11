"""Investigation + remediation safety: gates, idempotency, rollback, LLM fallback/grounding."""

from __future__ import annotations

import json

import httpx
import pytest
from sqlalchemy import func, select

from orbit.models import AuditEvent, Incident, IngestedBatch, RemediationExecution
from orbit.services import remediation as R
from orbit.services.incidents import InvalidTransition
from orbit.services.investigator.llm import OllamaClient
from orbit.services.investigator.service import investigate
from orbit.services.workspace import Workspace
from tests.conftest import simulate


def _incident(session, scenario, intensity="medium") -> Incident:
    return session.get(Incident, simulate(session, scenario, intensity)["incident_ids"][0])


def test_quarantine_flow_resolves_and_preserves_every_row(session):
    inc = _incident(session, "null_explosion", "medium")
    inv, plan = investigate(session, inc.id, "user:test")
    assert inv.engine == "rules" and plan.template == "QUARANTINE_INVALID"
    plan = R.validate(session, plan.id, "user:test")
    acct = plan.validation["accounting"]
    assert plan.status == "VALIDATED" and acct["balanced"]
    assert acct["kept_rows"] + acct["quarantined_rows"] == acct["input_rows"]
    assert not Workspace().batch_file("clean", "payments", inc.batch_id).exists()  # validation is isolated
    R.approve(session, plan.id, "user:approver", "ok")
    ex, replayed = R.execute(session, plan.id, "user:approver")
    session.expire_all()
    assert ex.status == "SUCCEEDED" and not replayed
    assert session.get(Incident, inc.id).status == "RESOLVED"
    led = session.scalar(select(IngestedBatch).where(IngestedBatch.batch_id == inc.batch_id))
    assert led.status == "REMEDIATED" and led.quarantined_rows == acct["quarantined_rows"]
    assert Workspace().batch_file("quarantine", "payments", inc.batch_id).exists()
    assert Workspace().batch_file("raw", "payments", inc.batch_id).exists()  # original preserved
    assert ex.verification["passed"] is True


def test_dedupe_restores_exactly_the_original_rows(session):
    inc = _incident(session, "duplicate_orders", "medium")
    _, plan = investigate(session, inc.id, "user:test")
    assert plan.template == "DEDUPLICATE"
    plan = R.validate(session, plan.id, "user:test")
    assert plan.validation["after"]["blocking_failures"] == []
    R.approve(session, plan.id, "user:test", None)
    R.execute(session, plan.id, "user:test")
    import pyarrow.parquet as pq

    from orbit.services.generator import daily_batches
    from orbit.services.orchestrator import profile

    p = profile()
    expected = daily_batches(p, p.day_index(inc.business_date))["orders"]
    published = pq.read_table(Workspace().batch_file("clean", "orders", inc.batch_id))
    assert sorted(published.column("order_id").to_pylist()) == sorted(expected.column("order_id").to_pylist())


def test_execute_requires_approval_and_approve_requires_validation(session):
    inc = _incident(session, "broken_foreign_keys")
    _, plan = investigate(session, inc.id, "user:test")
    with pytest.raises(R.RemediationError):
        R.approve(session, plan.id, "user:test", None)  # not validated
    with pytest.raises(R.RemediationError):
        R.execute(session, plan.id, "user:test")  # not approved
    R.validate(session, plan.id, "user:test")
    with pytest.raises(R.RemediationError):
        R.execute(session, plan.id, "user:test")  # validated but not approved
    assert session.scalar(select(func.count(RemediationExecution.id))) == 0


def test_repeated_execute_is_idempotent(session):
    inc = _incident(session, "broken_foreign_keys")
    _, plan = investigate(session, inc.id, "user:test")
    R.validate(session, plan.id, "user:test")
    R.approve(session, plan.id, "user:test", None)
    first, r1 = R.execute(session, plan.id, "user:test", idempotency_key="k-1")
    second, r2 = R.execute(session, plan.id, "user:test", idempotency_key="k-1")
    assert (r1, r2) == (False, True) and first.id == second.id
    assert session.scalar(select(func.count(RemediationExecution.id))) == 1
    assert session.scalar(select(func.count()).where(AuditEvent.action == "remediation.published")) == 1


def test_rejection_moves_to_manual_review_and_blocks_execution(session):
    inc = _incident(session, "duplicate_orders")
    _, plan = investigate(session, inc.id, "user:test")
    R.validate(session, plan.id, "user:test")
    R.reject(session, plan.id, "user:reviewer", "dedupe policy not agreed with finance")
    session.expire_all()
    assert session.get(Incident, inc.id).status == "MANUAL_REVIEW"
    with pytest.raises(R.RemediationError):
        R.approve(session, plan.id, "user:test", None)


def test_tampered_candidate_blocks_approval(session):
    inc = _incident(session, "broken_foreign_keys")
    _, plan = investigate(session, inc.id, "user:test")
    R.validate(session, plan.id, "user:test")
    cand = Workspace().remediation(plan.id) / "candidate.parquet"
    cand.write_bytes(cand.read_bytes() + b"tamper")
    with pytest.raises(R.RemediationError, match="modified"):
        R.approve(session, plan.id, "user:test", None)


def test_failed_verification_rolls_back(session, monkeypatch):
    inc = _incident(session, "broken_foreign_keys")
    _, plan = investigate(session, inc.id, "user:test")
    R.validate(session, plan.id, "user:test")
    R.approve(session, plan.id, "user:test", None)
    monkeypatch.setattr(R, "_verify", lambda *a, **k: {"passed": False, "failures": ["simulated verification failure"]})
    ex, _ = R.execute(session, plan.id, "user:test")
    session.expire_all()
    assert ex.status == "ROLLED_BACK"
    assert session.get(Incident, inc.id).status == "FAILED_REMEDIATION"
    assert not Workspace().batch_file("clean", "orders", inc.batch_id).exists()
    led = session.scalar(select(IngestedBatch).where(IngestedBatch.batch_id == inc.batch_id))
    assert led.status == "HELD"


def test_non_castable_schema_drift_goes_to_manual_review(session):
    inc = _incident(session, "schema_drift", "medium")
    inv, plan = investigate(session, inc.id, "user:test")
    session.expire_all()
    assert plan is None and session.get(Incident, inc.id).status == "MANUAL_REVIEW"
    assert "legacy" in inv.result["root_cause"]


def test_castable_schema_drift_is_repaired_by_safe_cast(session):
    inc = _incident(session, "schema_drift", "low")
    _, plan = investigate(session, inc.id, "user:test")
    assert plan.template == "SAFE_TYPE_CAST"
    plan = R.validate(session, plan.id, "user:test")
    assert plan.status == "VALIDATED"
    R.approve(session, plan.id, "user:test", None)
    ex, _ = R.execute(session, plan.id, "user:test")
    assert ex.status == "SUCCEEDED"


def test_missing_batch_replay_and_unrecoverable_variant(session):
    inc = _incident(session, "missing_batch", "medium")
    _, plan = investigate(session, inc.id, "user:test")
    assert plan.template == "REPLAY_BATCH"
    R.validate(session, plan.id, "user:test")
    R.approve(session, plan.id, "user:test", None)
    ex, _ = R.execute(session, plan.id, "user:test")
    assert ex.status == "SUCCEEDED"
    inc2 = _incident(session, "missing_batch", "high")
    _, plan2 = investigate(session, inc2.id, "user:test")
    assert plan2 is None


def test_incident_awaiting_approval_cannot_be_reinvestigated(session):
    inc = _incident(session, "broken_foreign_keys")
    _, plan = investigate(session, inc.id, "user:test")
    R.validate(session, plan.id, "user:test")
    with pytest.raises(InvalidTransition):
        investigate(session, inc.id, "user:test")


# --------------------------------------------------------------------------- LLM paths
def _mock_ollama(content_fn) -> OllamaClient:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "llama3.1:8b"}]})
        return httpx.Response(200, json={"message": {"content": json.dumps(content_fn(json.loads(req.content)))}})

    return OllamaClient("http://ollama.test", "llama3.1:8b", 5, transport=httpx.MockTransport(handler))


def _dx(evidence, category="DUPLICATE_KEYS"):
    return {"summary": "Duplicate order ids arrived in the batch.", "category": category,
            "root_cause": "Upstream retry re-sent rows.", "supporting_evidence": evidence,
            "impacted_assets": ["orders_clean"], "suggested_remediation": "Deduplicate.", "risks": [],
            "confidence": "medium", "confidence_rationale": "Check output is explicit.",
            "evidence_sufficient": True, "additional_information_needed": []}


def test_grounded_llm_output_is_used_and_labelled(session):
    inc = _incident(session, "duplicate_orders")
    inv, plan = investigate(session, inc.id, "user:test", use_llm=True, client=_mock_ollama(lambda b: _dx(["EV-01"])))
    assert inv.engine == "llm" and inv.model == "llama3.1:8b" and inv.grounding["valid"]
    assert plan.template == "DEDUPLICATE"  # template still chosen deterministically


def test_hallucinated_evidence_falls_back_to_rules(session):
    inc = _incident(session, "duplicate_orders")
    inv, _ = investigate(session, inc.id, "user:test", use_llm=True,
                         client=_mock_ollama(lambda b: _dx(["EV-01", "EV-99"])))
    assert inv.engine == "rules" and "EV-99" in inv.fallback_reason


def test_unavailable_llm_falls_back_to_rules(session):
    def down(req):
        raise httpx.ConnectError("refused")

    inc = _incident(session, "duplicate_orders")
    inv, _ = investigate(session, inc.id, "user:test", use_llm=True,
                         client=OllamaClient("http://ollama.test", "m", 1, transport=httpx.MockTransport(down)))
    assert inv.engine == "rules" and "unreachable" in inv.fallback_reason
    assert inv.result["supporting_evidence"]


def test_manually_waived_gap_stops_freshness_realerts(session):
    """Regression (found by the evaluation harness): an unrecoverable missing day, once a human
    resolves it, must not re-open a MISSING_BATCH incident on every later cycle."""
    from orbit.models import FreshnessWaiver
    from orbit.services.incidents import resolve_manually

    inc = _incident(session, "missing_batch", "high")
    _, plan = investigate(session, inc.id, "user:test")
    assert plan is None
    session.expire_all()
    resolve_manually(session, session.get(Incident, inc.id), "user:owner", "Upstream confirmed the day is lost")
    session.commit()
    assert session.scalar(select(func.count(FreshnessWaiver.id))) == 1
    result = simulate(session, "healthy")
    assert result["incident_ids"] == []  # without the waiver this re-raised MISSING_BATCH
