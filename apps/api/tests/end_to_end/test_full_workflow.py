"""End-to-end: the complete detection → investigation → remediation → verification story over HTTP.

Mirrors the 12-step scenario in the project brief. Schema drift with legacy identifiers is
*not* safely repairable, so the system must route it to manual review; the successful
automated remediation uses a separately supported scenario (duplicate orders).
"""

from __future__ import annotations

import pytest

pytestmark = pytest.mark.slow


def test_detect_investigate_remediate_verify(client):
    # 1. reset sandbox
    r = client.post("/api/demo/reset", headers={"X-Orbit-Actor": "user:e2e"})
    assert r.status_code == 200

    # 2. healthy baseline
    o = client.get("/api/overview?range=all").json()
    assert o["kpis"]["active_incidents"] == 0 and o["kpis"]["failed_runs"] == 0

    # 3. inject schema drift (legacy-format IDs → not safely castable)
    sim = client.post("/api/simulations", json={"scenario": "schema_drift", "intensity": "medium"}).json()
    detail = client.get(f"/api/simulations/{sim['id']}").json()
    assert detail["simulation"]["status"] == "COMPLETED"

    # 4–5. validation failure + persisted incident
    [inc] = detail["incidents"]
    assert inc["category"] == "SCHEMA_DRIFT" and inc["status"] == "DETECTED"
    run = client.get(f"/api/runs/{inc['run_id']}").json()
    assert run["run"]["status"] == "FAILED"
    assert any(q["check_type"] == "SCHEMA" and not q["passed"] for q in run["quality_results"])

    # 6. downstream impact via lineage traversal (risk, not blanket failure)
    lineage = client.get("/api/lineage").json()
    status = {n["id"]: n["health"]["status"] for n in lineage["nodes"]}
    assert status["orders_raw"] == "FAILED"
    assert status["executive_dashboard"] == "POTENTIALLY_IMPACTED"
    assert status["inventory_dashboard"] == "HEALTHY"

    # 7–8. investigation is evidence-grounded; unsafe drift → manual review
    inv = client.post(f"/api/incidents/{inc['id']}/investigate").json()
    assert inv["investigation"]["engine"] == "rules"  # no Ollama in CI; labelled honestly
    evidence_ids = {e["label"] for e in client.get(f"/api/incidents/{inc['id']}").json()["evidence"]}
    assert set(inv["investigation"]["result"]["supporting_evidence"]) <= evidence_ids
    assert inv["plan"] is None and inv["incident_status"] == "MANUAL_REVIEW"

    # separately supported scenario for automated recovery
    sim2 = client.post("/api/simulations", json={"scenario": "duplicate_orders", "intensity": "high"}).json()
    [inc2] = client.get(f"/api/simulations/{sim2['id']}").json()["incidents"]
    inv2 = client.post(f"/api/incidents/{inc2['id']}/investigate").json()
    plan_id = inv2["plan"]["id"]
    assert inv2["plan"]["template"] == "DEDUPLICATE"

    # 9. validate in isolation
    plan = client.post(f"/api/remediations/{plan_id}/validate").json()
    assert plan["status"] == "VALIDATED" and plan["validation"]["after"]["blocking_failures"] == []
    acct = plan["validation"]["accounting"]
    assert acct["balanced"] and acct["quarantined_rows"] > 0  # conflicting payloads are never guessed

    # 10. approve and execute (idempotent)
    assert client.post(f"/api/remediations/{plan_id}/approve", json={"comment": "verified counts"}).status_code == 200
    ex = client.post(f"/api/remediations/{plan_id}/execute", headers={"Idempotency-Key": "e2e-1"}).json()
    again = client.post(f"/api/remediations/{plan_id}/execute", headers={"Idempotency-Key": "e2e-1"}).json()
    assert ex["execution"]["status"] == "SUCCEEDED" and again["replayed"] is True
    assert again["execution"]["id"] == ex["execution"]["id"]

    # 11. final verification
    final = client.get(f"/api/incidents/{inc2['id']}").json()
    assert final["incident"]["status"] == "RESOLVED" and final["incident"]["resolved_at"]
    assert final["plans"][0]["execution"]["verification"]["passed"] is True
    status = {n["id"]: n["health"]["status"] for n in client.get("/api/lineage").json()["nodes"]}
    assert status["orders_raw"] == "FAILED"  # the unrepaired schema-drift incident is still open — honest
    client.post(f"/api/incidents/{inc['id']}/resolve", json={"note": "Upstream confirmed legacy IDs; batch stays held"})
    status = {n["id"]: n["health"]["status"] for n in client.get("/api/lineage").json()["nodes"]}
    assert set(status.values()) == {"HEALTHY"}

    # 12. audit history covers the whole lifecycle
    actions = [e["action"] for e in client.get(f"/api/audit?incident_id={inc2['id']}&page_size=200").json()["items"]]
    for a in ["incident.detected", "investigation.completed", "remediation.proposed", "remediation.validated",
              "remediation.approved", "remediation.published", "remediation.replayed", "remediation.verified"]:
        assert a in actions, a
    statuses = [e["payload"].get("to") for e in reversed(
        client.get(f"/api/audit?incident_id={inc2['id']}&page_size=200").json()["items"]) if e["action"] == "incident.status_changed"]
    assert statuses == ["INVESTIGATING", "REMEDIATION_PROPOSED", "VALIDATING", "AWAITING_APPROVAL", "REMEDIATING",
                        "VERIFYING", "RESOLVED"]
