"""Lineage traversal, severity classification and the incident state machine."""

from __future__ import annotations

import pytest

from orbit.models import IncidentCategory, IncidentStatus, Severity
from orbit.services.incidents import TRANSITIONS, can_transition, classify_severity
from orbit.services.lineage import Graph, compute_impact

EDGES = [
    ("orders_raw", "orders_clean"), ("orders_clean", "build_revenue"), ("payments_clean", "build_revenue"),
    ("build_revenue", "revenue_mart"), ("revenue_mart", "build_exec"), ("build_exec", "executive_dashboard"),
    ("customers_clean", "build_ca"), ("orders_clean", "build_ca"), ("build_ca", "customer_analytics"),
]
TYPES = {"executive_dashboard": "DASHBOARD", "revenue_mart": "ANALYTICS", "customer_analytics": "ANALYTICS"}


@pytest.fixture
def g() -> Graph:
    return Graph.from_edges([], EDGES)


def test_downstream_returns_shortest_paths(g):
    down = g.downstream("orders_raw")
    assert set(down) == {"orders_clean", "build_revenue", "revenue_mart", "build_exec", "executive_dashboard",
                         "build_ca", "customer_analytics"}
    assert down["executive_dashboard"] == ["orders_raw", "orders_clean", "build_revenue", "revenue_mart",
                                           "build_exec", "executive_dashboard"]


def test_upstream_closure(g):
    assert set(g.upstream("revenue_mart")) == {"build_revenue", "orders_clean", "payments_clean", "orders_raw"}


def test_impact_is_scoped_not_global(g):
    impact = {i["asset_id"]: i for i in compute_impact(g, ["payments_clean"], TYPES)}
    assert "customer_analytics" not in impact  # unrelated branch stays healthy
    assert impact["executive_dashboard"]["distance"] == 4
    assert impact["executive_dashboard"]["asset_type"] == "DASHBOARD"


def test_impact_excludes_other_failed_assets_and_keeps_nearest(g):
    impact = {i["asset_id"]: i for i in compute_impact(g, ["orders_raw", "orders_clean"], TYPES)}
    assert "orders_clean" not in impact
    assert impact["revenue_mart"]["via"] == "orders_clean" and impact["revenue_mart"]["distance"] == 2


def test_topological_order_and_cycle_detection(g):
    order = g.topological_order()
    assert order.index("orders_raw") < order.index("executive_dashboard")
    with pytest.raises(ValueError):
        Graph.from_edges([], EDGES + [("executive_dashboard", "orders_raw")]).topological_order()


@pytest.mark.parametrize("category,ratio,types,expected", [
    (IncidentCategory.SCHEMA_DRIFT, 1.0, ["DASHBOARD"], Severity.CRITICAL),
    (IncidentCategory.SCHEMA_DRIFT, 1.0, [], Severity.CRITICAL),
    (IncidentCategory.DUPLICATE_KEYS, 0.03, ["DASHBOARD"], Severity.HIGH),
    (IncidentCategory.DUPLICATE_KEYS, 0.03, ["ANALYTICS"], Severity.MEDIUM),
    (IncidentCategory.REFERENTIAL_INTEGRITY, 0.0005, [], Severity.LOW),
    (IncidentCategory.MISSING_BATCH, 0.0, [], Severity.HIGH),
    (IncidentCategory.NULL_RATE_ANOMALY, 0.45, ["DASHBOARD"], Severity.CRITICAL),
])
def test_severity_classification(category, ratio, types, expected):
    assert classify_severity(category, ratio, types) == expected


def test_happy_path_lifecycle_is_reachable():
    path = ["DETECTED", "INVESTIGATING", "REMEDIATION_PROPOSED", "VALIDATING", "AWAITING_APPROVAL",
            "REMEDIATING", "VERIFYING", "RESOLVED"]
    assert all(can_transition(a, b) for a, b in zip(path, path[1:], strict=False))


@pytest.mark.parametrize("src,dst", [
    ("DETECTED", "RESOLVED"), ("DETECTED", "REMEDIATING"), ("REMEDIATION_PROPOSED", "REMEDIATING"),
    ("VALIDATING", "REMEDIATING"), ("AWAITING_APPROVAL", "RESOLVED"), ("RESOLVED", "INVESTIGATING"),
])
def test_safety_gates_cannot_be_skipped(src, dst):
    assert not can_transition(src, dst)


def test_resolved_is_terminal_and_every_state_is_covered():
    assert TRANSITIONS[IncidentStatus.RESOLVED] == set()
    assert set(TRANSITIONS) == set(IncidentStatus)
