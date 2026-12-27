"""Contract-driven data quality engine.

Checks are generated from data contracts and executed as SQL in DuckDB against an Arrow
batch registered as ``batch``. Every check returns a :class:`CheckOutcome` with the
observed metric, threshold, failing-row count and a *sanitised* sample of offending
records — the raw material for incident evidence.

Quality checks never mutate data. The same predicates are reused by the remediation
engine (:func:`invalid_row_predicate`) so "what failed" and "what gets quarantined" can
never drift apart.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import duckdb
import pyarrow as pa

from orbit.models import CheckSeverity, CheckType
from orbit.services.contracts import Contract, arrow_to_logical

SAMPLE_LIMIT = 5


@dataclass
class CheckDef:
    id: str
    asset_id: str
    check_type: CheckType
    column: str | None
    severity: CheckSeverity
    description: str
    params: dict[str, Any] = field(default_factory=dict)


@dataclass
class CheckOutcome:
    check_id: str
    asset_id: str
    check_type: CheckType
    column: str | None
    severity: CheckSeverity
    passed: bool
    observed_value: float | None
    threshold: float | None
    failed_rows: int
    total_rows: int
    message: str
    details: dict[str, Any] = field(default_factory=dict)
    duration_ms: float = 0.0

    @property
    def blocking_failure(self) -> bool:
        return not self.passed and self.severity == CheckSeverity.BLOCKING


def check_id(contract: str, check_type: CheckType, column: str | None = None) -> str:
    return f"{contract}.{column or '_table'}.{check_type.value.lower()}"


# --------------------------------------------------------------------------- definitions
def define_checks(c: Contract) -> list[CheckDef]:
    asset = c.raw_asset
    out = [
        CheckDef(check_id(c.name, CheckType.SCHEMA), asset, CheckType.SCHEMA, None, CheckSeverity.BLOCKING,
                 f"Batch schema matches contract {c.name} v{c.version} (names, order-insensitive, and types)",
                 {"columns": [col.model_dump(include={"name", "type", "nullable"}) for col in c.columns]}),
        CheckDef(check_id(c.name, CheckType.UNIQUE, c.primary_key), asset, CheckType.UNIQUE, c.primary_key,
                 CheckSeverity.BLOCKING, f"`{c.primary_key}` is unique within the batch and across published data"),
    ]
    for col in c.columns:
        if not col.nullable:
            out.append(CheckDef(check_id(c.name, CheckType.NOT_NULL, col.name), asset, CheckType.NOT_NULL, col.name,
                                CheckSeverity.BLOCKING, f"`{col.name}` is never null", {"max_null_rate": 0.0}))
        elif col.max_null_rate is not None:
            out.append(CheckDef(check_id(c.name, CheckType.NULL_RATE, col.name), asset, CheckType.NULL_RATE, col.name,
                                CheckSeverity.BLOCKING,
                                f"`{col.name}` null rate ≤ {col.max_null_rate:.0%}",
                                {"max_null_rate": col.max_null_rate}))
        if col.accepted_values:
            out.append(CheckDef(check_id(c.name, CheckType.ACCEPTED_VALUES, col.name), asset,
                                CheckType.ACCEPTED_VALUES, col.name, CheckSeverity.BLOCKING,
                                f"`{col.name}` ∈ {{{', '.join(col.accepted_values)}}}",
                                {"accepted_values": col.accepted_values}))
        if col.min is not None or col.max is not None:
            out.append(CheckDef(check_id(c.name, CheckType.RANGE, col.name), asset, CheckType.RANGE, col.name,
                                CheckSeverity.BLOCKING, f"`{col.name}` within [{col.min}, {col.max}]",
                                {"min": col.min, "max": col.max}))
    for fk in c.foreign_keys:
        sev = CheckSeverity.BLOCKING if fk.severity == "blocking" else CheckSeverity.WARN
        out.append(CheckDef(check_id(c.name, CheckType.FOREIGN_KEY, fk.column), asset, CheckType.FOREIGN_KEY,
                            fk.column, sev, f"`{fk.column}` references published `{fk.references}`",
                            {"references": fk.references}))
    if c.cadence == "daily" and c.freshness:
        out.append(CheckDef(check_id(c.name, CheckType.FRESHNESS), asset, CheckType.FRESHNESS, None,
                            CheckSeverity.BLOCKING,
                            f"A batch arrives for every business date (max lag {c.freshness.max_lag_days}d)",
                            {"max_lag_days": c.freshness.max_lag_days}))
    if c.volume:
        v = c.volume
        out.append(CheckDef(check_id(c.name, CheckType.VOLUME, c.primary_key), asset, CheckType.VOLUME, c.primary_key,
                            CheckSeverity.BLOCKING if v.severity == "blocking" else CheckSeverity.WARN,
                            f"Distinct `{c.primary_key}` count is in line with the last {v.window} published batches "
                            f"(robust z ≤ {v.z_threshold} or change < {v.min_relative_change:.0%})",
                            v.model_dump()))
    return out


def transform_row_count_check(asset_id: str) -> CheckDef:
    return CheckDef(f"{asset_id}._table.row_count", asset_id, CheckType.ROW_COUNT, None, CheckSeverity.BLOCKING,
                    "Model output is non-empty", {"min_rows": 1})


# --------------------------------------------------------------------------- sanitisation
_EMAIL = re.compile(r"([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)")
_CTRL = re.compile(r"[\x00-\x1f\x7f]")


def sanitize_value(v: Any) -> Any:
    """Records are untrusted input: mask PII, strip control chars, cap length."""
    if v is None or isinstance(v, (int, float, bool)):
        return v
    s = _CTRL.sub(" ", str(v))
    s = _EMAIL.sub(r"\1***@\2", s)
    return s if len(s) <= 64 else s[:61] + "..."


def sanitize_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{k: sanitize_value(v) for k, v in r.items()} for r in rows]


def _rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict[str, Any]]:
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    return sanitize_rows([dict(zip(cols, r, strict=True)) for r in cur.fetchall()])


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _lit(v: str) -> str:
    return "'" + v.replace("'", "''") + "'"


# --------------------------------------------------------------------------- schema
def validate_schema(c: Contract, schema: pa.Schema) -> CheckOutcome:
    t0 = time.perf_counter()
    observed = {f.name: arrow_to_logical(f.type) for f in schema}
    expected = {col.name: col.type for col in c.columns}
    missing = [n for n in expected if n not in observed]
    unexpected = [n for n in observed if n not in expected]
    mismatched = [
        {"column": n, "expected": expected[n], "observed": observed[n]}
        for n in expected if n in observed and observed[n] != expected[n]
    ]
    passed = not (missing or unexpected or mismatched)
    parts = []
    if mismatched:
        parts.append("type mismatch on " + ", ".join(f"`{m['column']}` ({m['expected']}→{m['observed']})" for m in mismatched))
    if missing:
        parts.append("missing " + ", ".join(f"`{m}`" for m in missing))
    if unexpected:
        parts.append("unexpected " + ", ".join(f"`{u}`" for u in unexpected))
    return CheckOutcome(
        check_id=check_id(c.name, CheckType.SCHEMA), asset_id=c.raw_asset, check_type=CheckType.SCHEMA,
        column=None, severity=CheckSeverity.BLOCKING, passed=passed,
        observed_value=float(len(missing) + len(unexpected) + len(mismatched)), threshold=0.0,
        failed_rows=0, total_rows=0,
        message="Schema matches contract" if passed else "Schema drift: " + "; ".join(parts),
        details={
            "contract_version": c.version,
            "expected": [{"name": k, "type": v} for k, v in expected.items()],
            "observed": [{"name": k, "type": v} for k, v in observed.items()],
            "missing_columns": missing, "unexpected_columns": unexpected, "type_mismatches": mismatched,
        },
        duration_ms=(time.perf_counter() - t0) * 1000,
    )


def compatible_columns(c: Contract, schema: pa.Schema) -> set[str]:
    observed = {f.name: arrow_to_logical(f.type) for f in schema}
    return {col.name for col in c.columns if observed.get(col.name) == col.type}


# --------------------------------------------------------------------------- row predicates
def invalid_row_predicate(c: Contract, d: CheckDef) -> str | None:
    """SQL predicate selecting rows that violate a row-level check (None for table-level checks)."""
    col = _q(d.column) if d.column else None
    match d.check_type:
        case CheckType.NOT_NULL:
            return f"{col} IS NULL"
        case CheckType.ACCEPTED_VALUES:
            vals = ", ".join(_lit(v) for v in d.params["accepted_values"])
            return f"({col} IS NOT NULL AND {col} NOT IN ({vals}))"
        case CheckType.RANGE:
            conds = []
            if d.params.get("min") is not None:
                conds.append(f"{col} < {float(d.params['min'])}")
            if d.params.get("max") is not None:
                conds.append(f"{col} > {float(d.params['max'])}")
            return f"({col} IS NOT NULL AND ({' OR '.join(conds)}))"
        case CheckType.FOREIGN_KEY:
            ref_contract, ref_col = d.params["references"].split(".")
            return f"({col} IS NOT NULL AND {col} NOT IN (SELECT {_q(ref_col)} FROM {ref_contract}_clean))"
    return None


# --------------------------------------------------------------------------- row checks
def run_row_checks(
    con: duckdb.DuckDBPyConnection,
    c: Contract,
    checks: list[CheckDef],
    usable_columns: set[str],
    relation: str = "batch",
) -> list[CheckOutcome]:
    """Run every non-schema, non-freshness check whose column is type-compatible.

    ``<source>_clean`` views must already be registered (published data excluding the
    batch under test) for uniqueness and referential checks.
    """
    total = con.execute(f"SELECT COUNT(*) FROM {relation}").fetchone()[0]
    pk = c.primary_key
    out: list[CheckOutcome] = []
    for d in checks:
        if d.check_type in (CheckType.SCHEMA, CheckType.FRESHNESS, CheckType.ROW_COUNT, CheckType.VOLUME):
            continue
        if d.column and d.column not in usable_columns:
            continue  # column drifted: schema check already reports it, value checks would be meaningless
        t0 = time.perf_counter()
        if d.check_type == CheckType.UNIQUE:
            o = _unique(con, c, d, relation, total, usable_columns)
        elif d.check_type == CheckType.NULL_RATE:
            nulls = con.execute(f"SELECT COUNT(*) FROM {relation} WHERE {_q(d.column)} IS NULL").fetchone()[0]
            rate = nulls / total if total else 0.0
            thr = float(d.params["max_null_rate"])
            o = _outcome(d, rate <= thr, rate, thr, nulls, total,
                         f"`{d.column}` null rate {rate:.2%} (threshold {thr:.0%})",
                         {"null_count": nulls, "expected_null_rate": thr, "observed_null_rate": rate})
        else:
            pred = invalid_row_predicate(c, d)
            assert pred is not None
            bad = con.execute(f"SELECT COUNT(*) FROM {relation} WHERE {pred}").fetchone()[0]
            details: dict[str, Any] = {}
            if bad:
                details["sample_records"] = _rows(con, f"SELECT * FROM {relation} WHERE {pred} ORDER BY {_q(pk)} LIMIT {SAMPLE_LIMIT}")
                if pk in usable_columns:
                    details["sample_keys"] = [r[0] for r in con.execute(
                        f"SELECT {_q(pk)} FROM {relation} WHERE {pred} ORDER BY 1 LIMIT 20").fetchall()]
            rate = bad / total if total else 0.0
            if d.check_type == CheckType.NOT_NULL:
                details.update({"expected_null_rate": 0.0, "observed_null_rate": rate, "null_count": bad})
                msg = f"`{d.column}` has {bad:,} nulls ({rate:.2%}); contract requires 0%"
            elif d.check_type == CheckType.FOREIGN_KEY:
                details["references"] = d.params["references"]
                if bad:
                    details["orphan_values"] = [r[0] for r in con.execute(
                        f"SELECT DISTINCT {_q(d.column)} FROM {relation} WHERE {pred} ORDER BY 1 LIMIT 10").fetchall()]
                msg = f"{bad:,} rows reference `{d.params['references']}` values that do not exist"
            else:
                msg = f"{bad:,} rows violate {d.description}"
            o = _outcome(d, bad == 0, rate, 0.0, bad, total, msg if bad else f"{d.description}: OK", details)
        o.duration_ms = (time.perf_counter() - t0) * 1000
        out.append(o)
    return out


def _unique(con: duckdb.DuckDBPyConnection, c: Contract, d: CheckDef, relation: str, total: int,
            usable: set[str]) -> CheckOutcome:
    pk = _q(c.primary_key)
    cols = ", ".join(_q(n) for n in c.column_names if n in usable)
    within_keys, within_rows = con.execute(
        f"SELECT COUNT(*), COALESCE(SUM(n), 0) FROM (SELECT {pk}, COUNT(*) n FROM {relation} "
        f"WHERE {pk} IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)").fetchone()
    # duplicate keys whose copies are byte-identical (safe to collapse) vs conflicting payloads
    conflicting = con.execute(
        f"SELECT COUNT(*) FROM (SELECT {pk} FROM (SELECT DISTINCT {cols} FROM {relation}) "
        f"GROUP BY 1 HAVING COUNT(*) > 1)").fetchone()[0]
    clean_view = c.clean_asset
    cross = con.execute(
        f"SELECT COUNT(DISTINCT b.{pk}) FROM {relation} b JOIN {clean_view} p ON b.{pk} = p.{pk}").fetchone()[0]
    cross_exact = con.execute(
        f"SELECT COUNT(*) FROM (SELECT DISTINCT {cols} FROM {relation} INTERSECT SELECT {cols} FROM {clean_view})"
    ).fetchone()[0]
    dup_rows = int(within_rows - within_keys) + int(cross)
    passed = within_keys == 0 and cross == 0
    sample = [r[0] for r in con.execute(
        f"SELECT {pk} FROM {relation} GROUP BY 1 HAVING COUNT(*) > 1 "
        f"UNION SELECT b.{pk} FROM {relation} b JOIN {clean_view} p USING ({pk}) ORDER BY 1 LIMIT 20").fetchall()]
    rate = dup_rows / total if total else 0.0
    return _outcome(
        d, passed, rate, 0.0, dup_rows, total,
        f"`{c.primary_key}` unique" if passed else
        f"{int(within_keys) + int(cross):,} duplicated `{c.primary_key}` values ({dup_rows:,} surplus rows)",
        {
            "duplicate_keys_within_batch": int(within_keys),
            "surplus_rows_within_batch": int(within_rows - within_keys),
            "conflicting_keys_within_batch": int(conflicting),
            "keys_already_published": int(cross),
            "exact_replays_of_published_rows": int(cross_exact),
            "sample_keys": sample,
        },
    )


def _outcome(d: CheckDef, passed: bool, observed: float | None, threshold: float | None, failed: int, total: int,
             message: str, details: dict[str, Any]) -> CheckOutcome:
    return CheckOutcome(
        check_id=d.id, asset_id=d.asset_id, check_type=d.check_type, column=d.column, severity=d.severity,
        passed=passed, observed_value=observed, threshold=threshold, failed_rows=int(failed), total_rows=int(total),
        message=message, details=details,
    )


# --------------------------------------------------------------------------- freshness
def freshness_check(
    c: Contract, arrived_dates: set[date], start: date, as_of: date, last_arrival: dict[str, Any] | None
) -> CheckOutcome:
    """Every business date from ``start`` to ``as_of - max_lag`` must have an arrived batch."""
    t0 = time.perf_counter()
    lag = c.freshness.max_lag_days if c.freshness else 0
    expected: list[date] = []
    d = start
    while d <= as_of - timedelta(days=lag):
        expected.append(d)
        d += timedelta(days=1)
    missing = [x for x in expected if x not in arrived_dates]
    latest = max(arrived_dates) if arrived_dates else None
    lag_days = (as_of - latest).days if latest else None
    defn = next(x for x in define_checks(c) if x.check_type == CheckType.FRESHNESS)
    o = _outcome(
        defn, not missing, float(lag_days) if lag_days is not None else None, float(lag), len(missing),
        len(expected),
        "Every expected batch has arrived" if not missing else
        f"No batch received for {', '.join(m.isoformat() for m in missing)} "
        f"(last arrival: {latest.isoformat() if latest else 'never'})",
        {
            "as_of_business_date": as_of.isoformat(),
            "missing_business_dates": [m.isoformat() for m in missing],
            "latest_business_date": latest.isoformat() if latest else None,
            "lag_days": lag_days,
            "max_lag_days": lag,
            "last_successful_ingestion": last_arrival,
        },
    )
    o.duration_ms = (time.perf_counter() - t0) * 1000
    return o


# --------------------------------------------------------------------------- volume
def volume_check(c: Contract, observed: int, history: list[tuple[date, int]]) -> CheckOutcome | None:
    """Robust volume test for one batch against the source's own published history.

    ``history`` is ``[(business_date, distinct_keys)]`` for earlier published batches, newest first.
    Baseline: median and MAD of the last ``window`` values; σ̂ = 1.4826·MAD, falling back to
    1.2533·mean-absolute-deviation when MAD is 0, floored at one key. The batch fails only if
    |z| > ``z_threshold`` **and** |Δ| / median ≥ ``min_relative_change``. Pure arithmetic: the same
    inputs always give the same verdict.
    """
    if not c.volume:
        return None
    t0 = time.perf_counter()
    v = c.volume
    defn = next(x for x in define_checks(c) if x.check_type == CheckType.VOLUME)
    window = [n for _, n in history[: v.window]]
    if len(window) < v.min_history:
        o = _outcome(defn, True, float(observed), None, 0, observed,
                     f"Volume not evaluated: {len(window)} of {v.min_history} required published batches in history",
                     {"history_size": len(window), "evaluated": False})
        o.duration_ms = (time.perf_counter() - t0) * 1000
        return o
    s = sorted(window)
    m = len(s) // 2
    median = float(s[m] if len(s) % 2 else (s[m - 1] + s[m]) / 2)
    devs = sorted(abs(x - median) for x in window)
    mad = float(devs[m] if len(devs) % 2 else (devs[m - 1] + devs[m]) / 2)
    sigma = 1.4826 * mad if mad > 0 else 1.2533 * (sum(devs) / len(devs))
    sigma = max(sigma, 1.0)
    z = (observed - median) / sigma
    rel = (observed - median) / median if median else (0.0 if observed == 0 else 1.0)
    half = max(v.z_threshold * sigma, v.min_relative_change * median)
    low, high = max(0.0, median - half), median + half
    anomalous = abs(z) > v.z_threshold and abs(rel) >= v.min_relative_change
    direction = "drop" if observed < median else "spike"
    o = _outcome(
        defn, not anomalous, float(observed), round(v.z_threshold, 3), int(abs(observed - median)) if anomalous else 0,
        int(round(median)),
        (f"Volume {direction}: {observed:,} distinct `{c.primary_key}` vs a median of {median:,.0f} over the last "
         f"{len(window)} published batches ({rel:+.0%}, robust z {z:+.1f}; expected {low:,.0f}–{high:,.0f})")
        if anomalous else
        f"Volume normal: {observed:,} distinct keys (median {median:,.0f}, {rel:+.1%}, expected {low:,.0f}–{high:,.0f})",
        {
            "evaluated": True, "observed_keys": observed, "median": median, "mad": mad, "sigma": round(sigma, 3),
            "robust_z": round(z, 3), "relative_change": round(rel, 4), "direction": direction if anomalous else None,
            "expected_low": round(low), "expected_high": round(high), "z_threshold": v.z_threshold,
            "min_relative_change": v.min_relative_change,
            "history": [{"business_date": d.isoformat(), "keys": n} for d, n in history[: v.window]],
        },
    )
    o.duration_ms = (time.perf_counter() - t0) * 1000
    return o
