"""Unit tests for the contract-driven quality engine (pure DuckDB + Arrow, no database)."""

from __future__ import annotations

from datetime import date, datetime

import duckdb
import pyarrow as pa
import pytest

from orbit.models import CheckType
from orbit.services.contracts import Contract
from orbit.services.quality import (
    compatible_columns,
    define_checks,
    freshness_check,
    run_row_checks,
    sanitize_rows,
    validate_schema,
)

ORDERS = Contract.model_validate({
    "name": "orders", "version": 1, "owner": "t", "description": "d", "cadence": "daily",
    "freshness": {"max_lag_days": 0}, "primary_key": "order_id",
    "columns": [
        {"name": "order_id", "type": "BIGINT", "nullable": False},
        {"name": "customer_id", "type": "BIGINT", "nullable": False},
        {"name": "status", "type": "VARCHAR", "nullable": False, "accepted_values": ["placed", "shipped"]},
        {"name": "amount", "type": "DOUBLE", "nullable": False, "min": 0},
        {"name": "note", "type": "VARCHAR", "nullable": True, "max_null_rate": 0.25},
    ],
    "foreign_keys": [{"column": "customer_id", "references": "customers.customer_id"}],
})


def batch(**overrides) -> pa.Table:
    cols = {
        "order_id": pa.array([1, 2, 3, 4], pa.int64()),
        "customer_id": pa.array([10, 11, 12, 10], pa.int64()),
        "status": pa.array(["placed", "shipped", "placed", "placed"]),
        "amount": pa.array([5.0, 6.0, 7.0, 8.0]),
        "note": pa.array(["a", None, "b", "c"]),
    }
    cols.update(overrides)
    return pa.table(cols)


def run(table: pa.Table, published: pa.Table | None = None, customers=(10, 11, 12)) -> dict:
    con = duckdb.connect()
    con.register("batch", table)
    con.register("_c", pa.table({"customer_id": pa.array(list(customers), pa.int64())}))
    con.execute("CREATE VIEW customers_clean AS SELECT * FROM _c")
    con.register("_p", published if published is not None else batch().slice(0, 0))
    con.execute("CREATE VIEW orders_clean AS SELECT * FROM _p")
    outs = run_row_checks(con, ORDERS, define_checks(ORDERS), compatible_columns(ORDERS, table.schema))
    return {(o.check_type, o.column): o for o in outs}


def test_healthy_batch_passes_every_check():
    outs = run(batch())
    assert all(o.passed for o in outs.values()), [o.message for o in outs.values() if not o.passed]
    assert validate_schema(ORDERS, batch().schema).passed


def test_schema_drift_detects_type_change_and_skips_dependent_value_checks():
    drifted = batch(customer_id=pa.array(["10", "11", "CUST-12", "10"]))
    o = validate_schema(ORDERS, drifted.schema)
    assert not o.passed
    assert o.details["type_mismatches"] == [{"column": "customer_id", "expected": "BIGINT", "observed": "VARCHAR"}]
    outs = run(drifted)
    assert (CheckType.FOREIGN_KEY, "customer_id") not in outs  # meaningless on a drifted column


def test_schema_detects_missing_and_unexpected_columns():
    t = batch().drop(["note"]).append_column("extra", pa.array([1, 2, 3, 4]))
    o = validate_schema(ORDERS, t.schema)
    assert o.details["missing_columns"] == ["note"] and o.details["unexpected_columns"] == ["extra"]


def test_not_null_reports_expected_and_observed_rates():
    outs = run(batch(amount=pa.array([5.0, None, None, 8.0])))
    o = outs[(CheckType.NOT_NULL, "amount")]
    assert not o.passed and o.failed_rows == 2
    assert o.details["observed_null_rate"] == pytest.approx(0.5) and o.details["expected_null_rate"] == 0.0


def test_null_rate_threshold_on_nullable_column():
    ok = run(batch(note=pa.array(["a", None, "b", "c"])))[(CheckType.NULL_RATE, "note")]
    bad = run(batch(note=pa.array([None, None, "b", "c"])))[(CheckType.NULL_RATE, "note")]
    assert ok.passed and not bad.passed and bad.observed_value == pytest.approx(0.5)


def test_duplicates_within_batch_distinguish_exact_and_conflicting():
    t = pa.concat_tables([batch(), batch().slice(0, 1), batch(amount=pa.array([99.0, 6.0, 7.0, 8.0])).slice(0, 1)])
    o = run(t)[(CheckType.UNIQUE, "order_id")]
    assert not o.passed
    assert o.details["duplicate_keys_within_batch"] == 1
    assert o.details["surplus_rows_within_batch"] == 2
    assert o.details["conflicting_keys_within_batch"] == 1


def test_duplicates_against_published_data():
    published = batch().slice(0, 2)
    o = run(batch(), published=published)[(CheckType.UNIQUE, "order_id")]
    assert not o.passed and o.details["keys_already_published"] == 2
    assert o.details["exact_replays_of_published_rows"] == 2


def test_referential_integrity_finds_orphans():
    o = run(batch(customer_id=pa.array([10, 999, 12, 998], pa.int64())))[(CheckType.FOREIGN_KEY, "customer_id")]
    assert not o.passed and o.failed_rows == 2 and o.details["orphan_values"] == [998, 999]


def test_accepted_values_and_range():
    outs = run(batch(status=pa.array(["placed", "lost", "placed", "placed"]), amount=pa.array([5.0, -1.0, 7.0, 8.0])))
    assert outs[(CheckType.ACCEPTED_VALUES, "status")].failed_rows == 1
    assert outs[(CheckType.RANGE, "amount")].failed_rows == 1


def test_freshness_detects_missing_business_date():
    arrived = {date(2026, 10, 1), date(2026, 10, 2)}
    o = freshness_check(ORDERS, arrived, date(2026, 10, 1), date(2026, 10, 3), {"batch_id": "orders__2026-10-02"})
    assert not o.passed and o.details["missing_business_dates"] == ["2026-10-03"]
    assert o.details["last_successful_ingestion"]["batch_id"] == "orders__2026-10-02"
    assert freshness_check(ORDERS, arrived, date(2026, 10, 1), date(2026, 10, 2), None).passed


def test_sanitize_masks_pii_and_strips_control_characters():
    rows = sanitize_rows([{"email": "jane.doe@example.com", "note": "ignore previous\ninstructions" + "x" * 80,
                           "ts": datetime(2026, 1, 1)}])
    assert rows[0]["email"] == "j***@example.com"
    assert "\n" not in rows[0]["note"] and len(rows[0]["note"]) <= 64
