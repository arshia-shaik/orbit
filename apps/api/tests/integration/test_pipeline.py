"""Ingestion, write-audit-publish, idempotency, retries, incident persistence and evidence."""

from __future__ import annotations

from sqlalchemy import func, select

from orbit.models import (
    AuditEvent,
    Incident,
    IncidentEvidence,
    IngestedBatch,
    PipelineRun,
    QualityResult,
    RunStatus,
    RunTrigger,
)
from orbit.services.orchestrator import run_cycle, workspace_state
from orbit.services.workspace import Workspace
from tests.conftest import TEST_PROFILE, simulate


def test_bootstrap_produces_healthy_history(session):
    runs = session.scalars(select(PipelineRun)).all()
    assert runs and all(r.status == RunStatus.SUCCESS for r in runs)
    assert session.scalar(select(func.count(Incident.id))) == 0
    assert session.scalar(select(func.count()).where(QualityResult.passed.is_(False))) == 0
    ws = Workspace()
    assert ws.clean_row_count("orders") == TEST_PROFILE["n_orders"]
    assert ws.curated("executive_dashboard").exists()
    assert {r.status for r in runs if r.pipeline_id == "ingest_orders"} == {"SUCCESS"}


def test_reprocessing_the_same_day_is_idempotent(session):
    state = workspace_state(session)
    before = session.scalar(select(func.count()).where(PipelineRun.pipeline_id.like("ingest_%")))
    run_cycle(session, state.business_date, RunTrigger.SCHEDULED)
    after = session.scalar(select(func.count()).where(PipelineRun.pipeline_id.like("ingest_%")))
    assert after == before  # identical batches are skipped via the ledger
    assert Workspace().clean_row_count("orders") == TEST_PROFILE["n_orders"]


def test_failed_batch_is_held_not_published_and_incident_persisted(session):
    result = simulate(session, "duplicate_orders", "medium")
    assert len(result["incident_ids"]) == 1
    inc = session.get(Incident, result["incident_ids"][0])
    assert inc.category == "DUPLICATE_KEYS" and inc.status == "DETECTED"
    ledger = session.scalar(select(IngestedBatch).where(IngestedBatch.batch_id == inc.batch_id))
    assert ledger.status == "HELD"
    assert not Workspace().batch_file("clean", "orders", inc.batch_id).exists()
    assert Workspace().batch_file("raw", "orders", inc.batch_id).exists()  # preserved for audit/remediation
    run = session.get(PipelineRun, inc.run_id)
    assert run.status == RunStatus.FAILED and run.output_rows == 0 and run.rejected_rows > 0
    assert inc.detection_latency_ms is not None and inc.detection_latency_ms > 0
    kinds = set(session.scalars(select(IncidentEvidence.kind).where(IncidentEvidence.incident_id == inc.id)))
    assert {"FAILED_CHECK", "RUN_METADATA", "LINEAGE_IMPACT"} <= kinds
    impacted = {i["asset_id"] for i in inc.impact["downstream"]}
    assert {"orders_clean", "revenue_mart", "executive_dashboard", "customer_analytics"} <= impacted
    assert "inventory_dashboard" not in impacted
    assert session.scalar(select(func.count()).where(AuditEvent.action == "incident.detected")) == 1


def test_downstream_models_keep_serving_last_good_data(session):
    simulate(session, "schema_drift", "medium")
    transforms = session.scalars(select(PipelineRun).where(PipelineRun.pipeline_id.like("build_%"))
                                 .order_by(PipelineRun.created_at.desc()).limit(4)).all()
    assert all(r.status == RunStatus.SUCCESS for r in transforms)
    assert Workspace().clean_row_count("orders") == TEST_PROFILE["n_orders"]


def test_missing_batch_creates_freshness_failure(session):
    result = simulate(session, "missing_batch", "medium")
    inc = session.get(Incident, result["incident_ids"][0])
    assert inc.category == "MISSING_BATCH"
    run = session.get(PipelineRun, inc.run_id)
    assert run.input_rows == 0 and run.status == "FAILED"
    ev = session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id,
                                                        IncidentEvidence.kind == "FAILED_CHECK")).first()
    assert ev.payload["last_successful_ingestion"]["batch_id"].startswith("orders__")


def test_healthy_simulation_creates_no_incident(session):
    result = simulate(session, "healthy")
    assert result["incident_ids"] == [] and result["failed_runs"] == 0


def test_unexpected_exception_is_retried_as_new_runs(session, monkeypatch):
    from orbit.services import pipelines

    calls = {"n": 0}
    real = pipelines.audit_batch

    def flaky(*a, **kw):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError("transient storage error")
        return real(*a, **kw)

    monkeypatch.setattr(pipelines, "audit_batch", flaky)
    simulate(session, "healthy")
    runs = session.scalars(select(PipelineRun).where(PipelineRun.pipeline_id == "ingest_orders")
                           .order_by(PipelineRun.created_at.desc()).limit(2)).all()
    retry, first = runs
    assert first.status == "FAILED" and "transient storage error" in first.error_message
    assert retry.status == "SUCCESS" and retry.attempt == 2 and retry.trigger == "RETRY"
    assert retry.retry_of_run_id == first.id


def test_baseline_is_never_modified_by_chaos(session, platform):
    from orbit.services.workspace import verify_baseline

    simulate(session, "null_explosion", "high")
    verify_baseline(platform / "baseline")  # raises if any canonical batch changed
