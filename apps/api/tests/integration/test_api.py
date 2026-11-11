"""HTTP contract: responses come from real records, errors use one envelope, guards hold."""

from __future__ import annotations

from orbit.config import get_settings


def test_health_and_overview_reflect_persisted_state(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["baseline"] == "verified" and h["llm"]["available"] is False
    o = client.get("/api/overview?range=all").json()
    k = o["kpis"]
    assert k["monitored_assets"] == 23 and k["total_pipelines"] == 9 and k["healthy_pipelines"] == 9
    assert k["active_incidents"] == 0 and k["failed_runs"] == 0 and k["quality_pass_rate"] == 1.0
    assert len(o["timeline"]) == 4 and o["timeline"][0]["records_ingested"] > 0


def test_lineage_graph_shape(client):
    g = client.get("/api/lineage").json()
    assert len(g["nodes"]) == 23 and len(g["edges"]) == 22  # 10 ingestion + 12 transformation edges
    assert g["summary"] == {"HEALTHY": 23}
    t = client.get("/api/lineage/orders_clean/traverse").json()
    assert {d["asset_id"] for d in t["downstream"]} >= {"revenue_mart", "executive_dashboard", "customer_analytics"}
    assert [u["asset_id"] for u in t["upstream"]][:1] == ["orders_raw"]


def test_pipelines_runs_and_run_detail(client):
    ps = client.get("/api/pipelines").json()
    assert {p["id"] for p in ps} >= {"ingest_orders", "build_revenue_mart"}
    page = client.get("/api/pipelines/ingest_orders/runs?page_size=2").json()
    assert page["total"] == 4 and len(page["items"]) == 2
    detail = client.get(f"/api/runs/{page['items'][0]['id']}").json()
    assert detail["logs"] and detail["quality_results"] and all(r["passed"] for r in detail["quality_results"])


def test_asset_detail_has_contract_checks_and_preview(client):
    a = client.get("/api/assets/orders_raw").json()
    assert a["schema"]["primary_key"] == "order_id"
    assert any(c["check_type"] == "UNIQUE" and c["latest"]["passed"] for c in a["checks"])
    assert client.get("/api/assets/orders_clean").json()["preview"]["rows"]


def test_error_envelope_for_404_and_422(client):
    r = client.get("/api/incidents/INC-9999")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    r = client.post("/api/simulations", json={"scenario": "schema_drift", "intensity": "extreme"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = client.post("/api/simulations", json={"scenario": "meteor_strike"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_scenario"
    r = client.get("/api/assets/bad id!")
    assert r.status_code == 422


def test_actor_header_is_validated_and_recorded(client):
    r = client.post("/api/simulations", json={"scenario": "healthy"}, headers={"X-Orbit-Actor": "robert'); DROP"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_actor"
    r = client.post("/api/simulations", json={"scenario": "healthy"}, headers={"X-Orbit-Actor": "user:alex"})
    assert r.status_code == 202
    events = client.get(f"/api/audit?simulation_id={r.json()['id']}").json()["items"]
    assert any(e["actor"] == "user:alex" for e in events)


def test_skipping_safety_gates_over_http_returns_409(client):
    sim = client.post("/api/simulations", json={"scenario": "duplicate_orders"}).json()
    inc_id = client.get(f"/api/simulations/{sim['id']}").json()["incidents"][0]["id"]
    inv = client.post(f"/api/incidents/{inc_id}/investigate").json()
    plan_id = inv["plan"]["id"]
    assert client.get(f"/api/incidents/{inc_id}").json()["allowed_actions"] == ["investigate", "validate", "reject"]
    r = client.post(f"/api/remediations/{plan_id}/execute")
    assert r.status_code == 409 and r.json()["error"]["code"] == "remediation_conflict"
    r = client.post(f"/api/remediations/{plan_id}/approve")
    assert r.status_code == 409
    r = client.post(f"/api/incidents/{inc_id}/resolve", json={"note": "close it please"})
    assert r.status_code == 409


def test_read_only_mode_blocks_mutations(client):
    get_settings().read_only = True
    try:
        for path, body in [("/api/simulations", {"scenario": "healthy"}), ("/api/demo/reset", None),
                           ("/api/incidents/INC-0001/investigate", None), ("/api/remediations/x/execute", None)]:
            r = client.post(path, json=body)
            assert r.status_code == 403 and r.json()["error"]["code"] == "read_only", path
        assert client.get("/api/overview").status_code == 200
    finally:
        get_settings().read_only = False


def test_openapi_documents_all_required_endpoints(client):
    paths = client.get("/openapi.json").json()["paths"]
    for p in ["/api/health", "/api/overview", "/api/assets", "/api/assets/{asset_id}", "/api/lineage",
              "/api/pipelines", "/api/pipelines/{pipeline_id}/runs", "/api/incidents", "/api/incidents/{incident_id}",
              "/api/simulations", "/api/incidents/{incident_id}/investigate", "/api/remediations/{plan_id}/validate",
              "/api/remediations/{plan_id}/approve", "/api/remediations/{plan_id}/execute", "/api/demo/reset",
              "/api/events"]:
        assert p in paths, p


def test_aggregate_rates_are_fractions_not_booleans(client):
    """Regression: SUM over a boolean column must not be coerced back to bool by the ORM."""
    a = client.get("/api/assets/orders_raw").json()["asset"]
    assert a["quality_pass_rate"] == 1.0
    p = next(x for x in client.get("/api/pipelines").json() if x["id"] == "ingest_orders")
    assert p["success_rate"] == 1.0 and p["total_runs"] == 4
