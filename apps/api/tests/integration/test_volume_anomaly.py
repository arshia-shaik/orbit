"""Partial export end to end: valid rows, missing volume → held, diagnosed, replayed, verified."""

from __future__ import annotations

from sqlalchemy import select

from orbit.models import Incident, IngestedBatch
from orbit.services import remediation as R
from orbit.services.investigator.service import investigate
from tests.conftest import simulate


def _sim(session, intensity):
    res = simulate(session, "volume_drop", intensity)
    return [session.get(Incident, i) for i in res["incident_ids"]]


def _warm_history(session, days=5):
    for _ in range(days):  # the small test profile bootstraps only 4 days; volume needs 5
        assert simulate(session, "healthy", "medium")["incident_ids"] == []


def test_partial_export_is_held_and_replayed_from_the_upstream_archive(session):
    _warm_history(session)
    incs = _sim(session, "medium")
    assert [i.category for i in incs] == ["VOLUME_ANOMALY"]  # no row-level check fired: the rows are valid
    inc = incs[0]
    led = session.scalar(select(IngestedBatch).where(IngestedBatch.batch_id == inc.batch_id))
    assert led.status == "HELD" and led.key_count < 0.5 * led.row_count / 0.4  # ~40% delivered

    inv, plan = investigate(session, inc.id, "user:test")
    assert inv.result["confidence"] == "medium" and "partial" in inv.result["root_cause"]
    assert plan is not None and plan.template == "REPLAY_BATCH" and plan.params["batch_ids"] == [inc.batch_id]

    plan = R.validate(session, plan.id, "user:test")
    assert plan.status == "VALIDATED"
    R.approve(session, plan.id, "user:approver", "complete export confirmed")
    ex, _ = R.execute(session, plan.id, "user:approver")
    session.expire_all()
    assert ex.status == "SUCCEEDED" and session.get(Incident, inc.id).status == "RESOLVED"
    led = session.scalar(select(IngestedBatch).where(IngestedBatch.batch_id == inc.batch_id))
    assert led.status in ("PUBLISHED", "REMEDIATED") and led.published_rows == led.key_count


def test_truncated_upstream_goes_to_manual_review(session):
    _warm_history(session)
    inc = _sim(session, "high")[0]
    _, plan = investigate(session, inc.id, "user:test")
    session.expire_all()
    assert plan is None and session.get(Incident, inc.id).status == "MANUAL_REVIEW"


def test_healthy_days_and_duplicates_do_not_trip_volume(session):
    _warm_history(session, 6)
    dup = simulate(session, "duplicate_orders", "high")["incident_ids"]
    cats = [session.get(Incident, i).category for i in dup]
    assert cats == ["DUPLICATE_KEYS"]  # distinct keys, not raw rows, so duplicates don't inflate volume


def test_replay_verification_respects_freshness_waivers(session):
    """Regression (found by the evaluation): after a human waived an unrecoverable lost day, a later
    REPLAY_BATCH must not fail verification because freshness re-counted the waived gap as missing."""
    from orbit.services.incidents import resolve_manually

    _warm_history(session)
    lost = session.get(Incident, simulate(session, "missing_batch", "high")["incident_ids"][0])
    investigate(session, lost.id, "user:test")
    session.expire_all()
    resolve_manually(session, session.get(Incident, lost.id), "user:test", "source confirmed the day is lost")
    session.commit()
    _warm_history(session, 1)

    inc = _sim(session, "low")[0]
    _, plan = investigate(session, inc.id, "user:test")
    plan = R.validate(session, plan.id, "user:test")
    R.approve(session, plan.id, "user:approver", "ok")
    ex, _ = R.execute(session, plan.id, "user:approver")
    session.expire_all()
    assert ex.status == "SUCCEEDED", ex.verification
    assert session.get(Incident, inc.id).status == "RESOLVED"
