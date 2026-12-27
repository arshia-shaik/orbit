"""Chaos Lab: deterministic fault injection into the *sandbox* landing zone.

A simulation advances the sandbox business clock by one day, generates that day's
healthy upstream batches (pure function of seed + day), applies one controlled fault
with a seeded RNG, delivers the batches to ``landing/`` and runs a normal platform
cycle. Detection, incidents and lineage impact come from the real pipeline — the
simulator never writes incidents or check results itself.

The canonical baseline is never touched: only ``data/workspaces/sandbox`` is written.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc

from orbit.config import get_settings
from orbit.models import IncidentCategory, RunTrigger, SimulationRun, SimulationStatus, utcnow
from orbit.services import audit
from orbit.services.generator import (
    Profile,
    daily_batch_id,
    daily_batches,
    generate_orders_for_day,
    write_parquet,
)
from orbit.services.orchestrator import PLATFORM_LOCK, next_business_date, profile, run_cycle
from orbit.services.pipelines import new_id
from orbit.services.workspace import Workspace

log = logging.getLogger("orbit.simulator")

INTENSITIES = ("low", "medium", "high")


@dataclass(frozen=True)
class Scenario:
    key: str
    title: str
    description: str
    target: str
    expected_category: IncidentCategory | None
    intensity_help: dict[str, str]


SCENARIOS: dict[str, Scenario] = {s.key: s for s in [
    Scenario("healthy", "Healthy batch", "Deliver a clean daily batch. Every contract check should pass.",
             "orders", None, {i: "No fault injected" for i in INTENSITIES}),
    Scenario("schema_drift", "Schema drift",
             "Upstream export changes `orders.customer_id` from integer to string.",
             "orders", IncidentCategory.SCHEMA_DRIFT,
             {"low": "All values remain numeric strings (\"123\") — losslessly castable",
              "medium": "10% of values use a legacy \"CUST-000123\" format",
              "high": "35% of values use a legacy \"CUST-000123\" format"}),
    Scenario("duplicate_orders", "Duplicate orders",
             "Upstream retry logic re-sends rows, duplicating `order_id` values.",
             "orders", IncidentCategory.DUPLICATE_KEYS,
             {"low": "1% exact duplicate rows",
              "medium": "3% exact duplicates + 50 rows re-sent from the previous day",
              "high": "8% duplicates incl. 15 conflicting payloads + 150 re-sent rows"}),
    Scenario("null_explosion", "Null explosion",
             "Payment processor stops populating the required `payments.amount` column.",
             "payments", IncidentCategory.NULL_RATE_ANOMALY,
             {"low": "5% of amounts null", "medium": "18% of amounts null", "high": "45% of amounts null"}),
    Scenario("missing_batch", "Missing batch",
             "The scheduled orders export never lands (the upstream system still holds it).",
             "orders", IncidentCategory.MISSING_BATCH,
             {"low": "orders batch not delivered", "medium": "orders batch not delivered",
              "high": "orders batch not delivered and not retained upstream (no replay possible)"}),
    Scenario("broken_foreign_keys", "Broken foreign keys",
             "Orders reference customers that do not exist in the customer master.",
             "orders", IncidentCategory.REFERENTIAL_INTEGRITY,
             {"low": "2% orphaned orders", "medium": "6% orphaned orders", "high": "15% orphaned orders"}),
    Scenario("volume_drop", "Partial export",
             "The orders export times out and delivers only part of the day. Every delivered row is valid, "
             "so only the statistical volume check can catch it.",
             "orders", IncidentCategory.VOLUME_ANOMALY,
             {"low": "30% of orders missing; the complete export is retained upstream",
              "medium": "60% of orders missing; the complete export is retained upstream",
              "high": "85% of orders missing; the upstream export itself is truncated (no replay)"}),
]}

FAULT_RATES = {
    "schema_drift": {"low": 0.0, "medium": 0.10, "high": 0.35},
    "duplicate_orders": {"low": 0.01, "medium": 0.03, "high": 0.08},
    "null_explosion": {"low": 0.05, "medium": 0.18, "high": 0.45},
    "broken_foreign_keys": {"low": 0.02, "medium": 0.06, "high": 0.15},
    "volume_drop": {"low": 0.30, "medium": 0.60, "high": 0.85},
}


class SimulationError(Exception):
    pass


# --------------------------------------------------------------------------- faults
def _idx(rng: np.random.Generator, n: int, rate: float) -> np.ndarray:
    k = int(round(n * rate))
    return np.sort(rng.choice(n, size=k, replace=False)) if k else np.array([], dtype=np.int64)


def inject_schema_drift(t: pa.Table, rng: np.random.Generator, rate: float) -> tuple[pa.Table, dict]:
    ids = t.column("customer_id").to_numpy()
    as_str = ids.astype(str).astype(object)
    legacy = _idx(rng, len(ids), rate)
    for i in legacy:
        as_str[i] = f"CUST-{ids[i]:06d}"
    col = pa.array(as_str, type=pa.string())
    t = t.set_column(t.schema.get_field_index("customer_id"), pa.field("customer_id", pa.string(), nullable=False), col)
    return t, {"column": "customer_id", "from_type": "BIGINT", "to_type": "VARCHAR", "legacy_format_rows": len(legacy),
               "legacy_examples": [as_str[i] for i in legacy[:3]]}


def inject_duplicates(t: pa.Table, rng: np.random.Generator, rate: float, intensity: str, p: Profile,
                      day_index: int) -> tuple[pa.Table, dict]:
    n = t.num_rows
    dup_idx = _idx(rng, n, rate)
    parts = [t, t.take(pa.array(dup_idx))]
    conflicting = 0
    if intensity == "high":
        conflict_idx = dup_idx[:15]
        c = t.take(pa.array(conflict_idx))
        amounts = pc.multiply(c.column("total_amount"), pa.scalar(1.5))
        i = c.schema.get_field_index("total_amount")
        c = c.set_column(i, t.schema.field(i), pc.round(amounts, 2))
        parts.append(c)
        conflicting = len(conflict_idx)
    replayed = {"low": 0, "medium": 50, "high": 150}[intensity]
    if replayed:
        prev = generate_orders_for_day(p, day_index - 1)
        parts.append(prev.slice(prev.num_rows - replayed, replayed))
    out = pa.concat_tables(parts)
    order = rng.permutation(out.num_rows)
    return out.take(pa.array(order)), {
        "exact_duplicate_rows": len(dup_idx), "conflicting_duplicate_rows": conflicting,
        "rows_replayed_from_previous_day": replayed, "sample_duplicated_keys": t.column("order_id").to_numpy()[dup_idx[:5]].tolist(),
    }


def inject_nulls(t: pa.Table, rng: np.random.Generator, rate: float, column: str) -> tuple[pa.Table, dict]:
    idx = _idx(rng, t.num_rows, rate)
    mask = np.zeros(t.num_rows, dtype=bool)
    mask[idx] = True
    col = t.column(column)
    new = pc.if_else(pa.array(mask), pa.scalar(None, type=col.type), col)
    i = t.schema.get_field_index(column)
    return t.set_column(i, pa.field(column, col.type, nullable=True), new), {"column": column, "null_rows": len(idx)}


def inject_orphans(t: pa.Table, rng: np.random.Generator, rate: float, p: Profile) -> tuple[pa.Table, dict]:
    idx = _idx(rng, t.num_rows, rate)
    ids = t.column("customer_id").to_numpy().copy()
    ids[idx] = p.n_customers + rng.integers(1, 50_000, len(idx))
    i = t.schema.get_field_index("customer_id")
    return t.set_column(i, t.schema.field(i), pa.array(ids, type=pa.int64())), {
        "column": "customer_id", "orphaned_rows": len(idx), "sample_orphan_ids": ids[idx[:5]].tolist()}


# --------------------------------------------------------------------------- execution
def start_simulation(session, scenario: str, intensity: str, actor: str, inline: bool | None = None,
                     seed: int | None = None) -> str:
    if scenario not in SCENARIOS:
        raise SimulationError(f"unknown scenario '{scenario}'")
    if intensity not in INTENSITIES:
        raise SimulationError(f"unknown intensity '{intensity}'")
    sim = SimulationRun(id=new_id("sim"), scenario=scenario, intensity=intensity,
                        seed=seed if seed is not None else get_settings().seed, status=SimulationStatus.PENDING,
                        initiated_by=actor)
    session.add(sim)
    audit.record(session, actor=actor, action="simulation.requested", entity_type="simulation", entity_id=sim.id,
                 simulation_id=sim.id, message=f"{SCENARIOS[scenario].title} ({intensity}) requested")
    session.commit()
    inline = get_settings().run_jobs_inline if inline is None else inline
    if inline:
        _execute(sim.id)
    else:
        threading.Thread(target=_execute, args=(sim.id,), name=f"sim-{sim.id}", daemon=True).start()
    return sim.id


def _execute(sim_id: str) -> None:
    from orbit.db import session_factory

    session = session_factory()()
    try:
        with PLATFORM_LOCK:
            run_simulation(session, sim_id)
    except Exception as exc:  # recorded on the simulation row and in the audit log
        log.exception("simulation %s failed", sim_id)
        session.rollback()
        sim = session.get(SimulationRun, sim_id)
        sim.status, sim.error_message, sim.finished_at = SimulationStatus.FAILED, f"{type(exc).__name__}: {exc}", utcnow()
        audit.record(session, actor=audit.SIMULATOR, action="simulation.failed", entity_type="simulation",
                     entity_id=sim_id, simulation_id=sim_id, message=str(exc))
        session.commit()
    finally:
        session.close()


def run_simulation(session, sim_id: str) -> None:
    sim = session.get(SimulationRun, sim_id)
    scenario = SCENARIOS[sim.scenario]
    p = profile()
    ws = Workspace()

    def step(action: str, message: str, **payload: Any) -> None:
        audit.record(session, actor=audit.SIMULATOR, action=f"simulation.{action}", entity_type="simulation",
                     entity_id=sim.id, simulation_id=sim.id, message=message, payload=payload)
        session.commit()

    business_date: date = next_business_date(session)
    day_index = p.day_index(business_date)
    sim.status, sim.started_at, sim.business_date = SimulationStatus.RUNNING, utcnow(), business_date
    step("started", f"Business date advanced to {business_date.isoformat()}", business_date=business_date.isoformat())

    batches = daily_batches(p, day_index)
    step("generated", "Generated upstream batches: " + ", ".join(f"{k} ({v.num_rows:,} rows)" for k, v in batches.items()),
         rows={k: v.num_rows for k, v in batches.items()})

    rng = np.random.default_rng([sim.seed, day_index, 0xC4A05])
    injection: dict[str, Any] = {"scenario": sim.scenario, "intensity": sim.intensity, "seed": sim.seed,
                                 "target": scenario.target}
    rate = FAULT_RATES.get(sim.scenario, {}).get(sim.intensity, 0.0)
    withheld: list[str] = []
    archive_only: dict[str, pa.Table] = {}
    archive_override: dict[str, pa.Table] = {}  # what the upstream system retains, when it differs from delivery
    fault: Callable[[], tuple[pa.Table, dict]] | None = {
        "schema_drift": lambda: inject_schema_drift(batches["orders"], rng, rate),
        "duplicate_orders": lambda: inject_duplicates(batches["orders"], rng, rate, sim.intensity, p, day_index),
        "null_explosion": lambda: inject_nulls(batches["payments"], rng, rate, "amount"),
        "broken_foreign_keys": lambda: inject_orphans(batches["orders"], rng, rate, p),
    }.get(sim.scenario)
    if fault:
        batches[scenario.target], details = fault()
        injection.update(details)
    elif sim.scenario == "missing_batch":
        withheld.append("orders")
        if sim.intensity != "high":
            archive_only["orders"] = batches["orders"]  # upstream retains it → replay possible
        injection.update({"withheld_sources": withheld, "retained_upstream": sim.intensity != "high"})
    elif sim.scenario == "volume_drop":
        full = batches["orders"]
        dropped = _idx(rng, full.num_rows, rate)
        keep = np.setdiff1d(np.arange(full.num_rows), dropped)
        batches["orders"] = full.take(pa.array(keep))
        if sim.intensity != "high":
            archive_override["orders"] = full  # the complete export still exists upstream
        injection.update({"delivered_rows": int(len(keep)), "complete_rows": full.num_rows,
                          "missing_rows": int(len(dropped)), "retained_upstream": sim.intensity != "high"})
    sim.injection = injection
    if sim.scenario != "healthy":
        step("fault_injected", f"Injected fault: {scenario.title} ({sim.intensity})", **injection)

    for source, table in batches.items():
        bid = daily_batch_id(source, business_date)
        if source in withheld:
            if source in archive_only:
                write_parquet(archive_only[source], ws.batch_file("archive", source, bid))
            continue
        write_parquet(archive_override.get(source, table), ws.batch_file("archive", source, bid))
        write_parquet(table, ws.batch_file("landing", source, bid))
    step("delivered", "Batches delivered to sandbox landing zone" +
         (f" (withheld: {', '.join(withheld)})" if withheld else ""), withheld=withheld)

    step("cycle_started", "Platform cycle started: ingest → audit → publish → transform")
    result = run_cycle(session, business_date, RunTrigger.SIMULATION, simulation_id=sim.id, ws=ws)
    failed = [r for r in result["runs"] if r["status"] == "FAILED"]
    sim.result = {**result, "failed_runs": len(failed), "expected_category": scenario.expected_category,
                  "detected": bool(result["incident_ids"]) if scenario.expected_category else None}
    sim.status, sim.finished_at = SimulationStatus.COMPLETED, utcnow()
    msg = (f"Detected {len(result['incident_ids'])} incident(s): {', '.join(result['incident_ids'])}"
           if result["incident_ids"] else "No incidents: every blocking check passed")
    step("completed", msg, incident_ids=result["incident_ids"], failed_runs=len(failed))
    session.commit()
