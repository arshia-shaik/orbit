"""Pipeline execution: write-audit-publish ingestion and DuckDB transformations.

Ingestion (per landed batch)
    1. Idempotency: the ingestion ledger is keyed by (source, batch_id) + content hash;
       an already-processed identical batch is skipped, a re-delivered batch reprocessed.
    2. Write: copy the landed file into the immutable ``raw`` layer (atomic rename).
    3. Audit: run every contract check against the batch in DuckDB.
    4. Publish: only if no BLOCKING check failed is the batch written to ``clean``.
       Otherwise it is HELD in raw — downstream models keep serving the last good
       data and an incident is opened. Nothing is silently dropped.

Run status follows PENDING → RUNNING → SUCCESS | FAILED. A failed quality gate is a
FAILED run. Unexpected exceptions are retried as *new* runs (attempt+1, trigger RETRY,
``retry_of_run_id`` set) so the retry history stays visible; quality failures are
deterministic and never retried.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any

import duckdb
import pyarrow as pa
from sqlalchemy import select
from sqlalchemy.orm import Session

from orbit.config import get_settings
from orbit.models import (
    Asset,
    BatchStatus,
    CheckType,
    IngestedBatch,
    PipelineRun,
    QualityResult,
    RunLog,
    RunStatus,
    RunTrigger,
    utcnow,
)
from orbit.services import audit
from orbit.services.catalog import TransformSpec, ingestion_pipeline_id
from orbit.services.contracts import Contract, get_contract
from orbit.services.generator import Profile, file_hash, parse_batch_date
from orbit.services.incidents import open_incidents_for_failures
from orbit.services.quality import (
    CheckOutcome,
    _q,
    compatible_columns,
    define_checks,
    freshness_check,
    invalid_row_predicate,
    run_row_checks,
    transform_row_count_check,
    validate_schema,
    volume_check,
)
from orbit.services.workspace import Workspace, read_batch

log = logging.getLogger("orbit.pipelines")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class RunHandle:
    """Wraps a PipelineRun row with structured logging helpers."""

    def __init__(self, session: Session, run: PipelineRun):
        self.session, self.run = session, run

    def log(self, level: str, event: str, message: str, **context: Any) -> None:
        self.session.add(RunLog(run_id=self.run.id, level=level, event=event, message=message,
                                context={k: _plain(v) for k, v in context.items()}))
        log.log(logging.getLevelName("WARNING" if level == "WARN" else level), "[%s] %s %s", self.run.id, event, message)

    def start(self) -> None:
        self.run.status = RunStatus.RUNNING
        self.run.started_at = utcnow()
        self.log("INFO", "run.started", f"{self.run.pipeline_id} started (attempt {self.run.attempt})",
                 trigger=self.run.trigger, batch_id=self.run.batch_id)
        self.session.commit()

    def finish(self, status: RunStatus, error: str | None = None) -> None:
        self.run.status = status
        self.run.finished_at = utcnow()
        self.run.duration_ms = (self.run.finished_at - self.run.started_at).total_seconds() * 1000
        self.run.error_message = error
        self.log("ERROR" if status == RunStatus.FAILED else "INFO", "run.finished",
                 f"{self.run.pipeline_id} finished with {status} in {self.run.duration_ms:.0f} ms",
                 input_rows=self.run.input_rows, output_rows=self.run.output_rows,
                 rejected_rows=self.run.rejected_rows)
        audit.record(self.session, actor=audit.SYSTEM, action=f"run.{status.lower()}", entity_type="pipeline_run",
                     entity_id=self.run.id, simulation_id=self.run.simulation_id,
                     message=f"{self.run.pipeline_id} → {status}",
                     payload={"pipeline_id": self.run.pipeline_id, "batch_id": self.run.batch_id})


def _plain(v: Any) -> Any:
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if hasattr(v, "item"):
        return v.item()
    return v


def _create_run(session: Session, pipeline_id: str, trigger: RunTrigger, *, batch_id: str | None = None,
                business_date: date | None = None, simulation_id: str | None = None, attempt: int = 1,
                retry_of: str | None = None, remediation_execution_id: str | None = None) -> RunHandle:
    run = PipelineRun(id=new_id("run"), pipeline_id=pipeline_id, status=RunStatus.PENDING, trigger=trigger,
                      batch_id=batch_id, business_date=business_date, simulation_id=simulation_id, attempt=attempt,
                      retry_of_run_id=retry_of, remediation_execution_id=remediation_execution_id,
                      input_rows=0, output_rows=0, rejected_rows=0, checks_passed=0, checks_failed=0,
                      checks_warned=0)
    session.add(run)
    session.flush()
    return RunHandle(session, run)


def execute_with_retries(session: Session, make_run: Callable[[int, str | None], RunHandle],
                         body: Callable[[RunHandle], None]) -> RunHandle:
    """Run ``body``; on an unexpected exception mark the run FAILED and retry as a new run."""
    max_attempts = get_settings().max_run_retries + 1
    retry_of: str | None = None
    for attempt in range(1, max_attempts + 1):
        h = make_run(attempt, retry_of)
        h.start()
        try:
            body(h)
            return h
        except Exception as exc:  # noqa: BLE001 — recorded, not swallowed: run is FAILED and retried
            session.rollback()
            run = session.get(PipelineRun, h.run.id)
            h = RunHandle(session, run)
            h.log("ERROR", "run.exception", f"{type(exc).__name__}: {exc}", attempt=attempt)
            h.finish(RunStatus.FAILED, error=f"{type(exc).__name__}: {exc}")
            session.commit()
            log.exception("run %s failed (attempt %s/%s)", run.id, attempt, max_attempts)
            if attempt == max_attempts:
                return h
            retry_of = run.id
    raise AssertionError("unreachable")


def persist_results(session: Session, run: PipelineRun, outcomes: list[CheckOutcome]) -> None:
    for o in outcomes:
        session.add(QualityResult(
            check_id=o.check_id, run_id=run.id, asset_id=o.asset_id, passed=o.passed, severity=o.severity,
            observed_value=o.observed_value, threshold=o.threshold, failed_rows=o.failed_rows,
            total_rows=o.total_rows, message=o.message,
            details={k: _jsonable(v) for k, v in o.details.items()}, duration_ms=o.duration_ms,
        ))
    run.checks_passed = (run.checks_passed or 0) + sum(o.passed for o in outcomes)
    run.checks_failed = (run.checks_failed or 0) + sum(o.blocking_failure for o in outcomes)
    run.checks_warned = (run.checks_warned or 0) + sum((not o.passed) and not o.blocking_failure for o in outcomes)


def _jsonable(v: Any) -> Any:
    if isinstance(v, dict):
        return {k: _jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    return _plain(v)


# --------------------------------------------------------------------------- batch audit
def audit_batch(ws: Workspace, c: Contract, table: pa.Table, batch_id: str,
                clean_override: dict[str, list] | None = None) -> tuple[list[CheckOutcome], int]:
    """Run all batch-level contract checks. Returns (outcomes, rows failing any row check)."""
    con = duckdb.connect()
    try:
        con.register("batch", table)
        ws.register_clean_views(con, exclude_batch=(c.name, batch_id))
        schema_o = validate_schema(c, table.schema)
        usable = compatible_columns(c, table.schema)
        defs = define_checks(c)
        outcomes = [schema_o, *run_row_checks(con, c, defs, usable)]
        if not schema_o.passed:
            rejected = table.num_rows
        else:
            preds = [p for d in defs if d.severity == "BLOCKING" and (p := invalid_row_predicate(c, d))]
            bad = con.execute(f"SELECT COUNT(*) FROM batch WHERE {' OR '.join(preds)}").fetchone()[0] if preds else 0
            uniq = next((o for o in outcomes if o.check_type == CheckType.UNIQUE), None)
            rejected = int(bad) + (uniq.failed_rows if uniq and not uniq.passed else 0)
        return outcomes, min(rejected, table.num_rows)
    finally:
        con.close()


def key_count(c: Contract, table: pa.Table, ws: Workspace | None = None, batch_id: str | None = None) -> int:
    """New distinct primary keys delivered: the volume measure.

    Duplicates inside the batch and keys already published (re-sent rows) don't count: the
    uniqueness check reports those, and counting them again would turn one fault into two incidents.
    """
    if c.primary_key not in table.column_names:
        return table.num_rows
    pk = _q(c.primary_key)
    con = duckdb.connect()
    try:
        con.register("batch", table)
        published = False
        if ws is not None:
            ws.register_clean_views(con, exclude_batch=(c.name, batch_id) if batch_id else None)
            published = bool(ws.clean_files(c.name))
        sql = f"SELECT COUNT(DISTINCT {pk}) FROM batch"
        if published:
            sql += f" WHERE {pk} IS NULL OR {pk} NOT IN (SELECT {pk} FROM {c.clean_asset})"
        try:
            return int(con.execute(sql).fetchone()[0])
        except duckdb.Error:  # e.g. the key's type drifted and can't be compared with published data
            return int(con.execute(f"SELECT COUNT(DISTINCT {pk}) FROM batch").fetchone()[0])
    finally:
        con.close()


def volume_history(session: Session, c: Contract, before: date) -> list[tuple[date, int]]:
    """Distinct-key counts of earlier batches that were published (or published after remediation), newest first."""
    rows = session.execute(
        select(IngestedBatch.business_date, IngestedBatch.key_count).where(
            IngestedBatch.source == c.name, IngestedBatch.business_date < before,
            IngestedBatch.status.in_((BatchStatus.PUBLISHED, BatchStatus.REMEDIATED)),
            IngestedBatch.key_count.is_not(None))
        .order_by(IngestedBatch.business_date.desc()).limit(c.volume.window if c.volume else 0)).all()
    return [(d, int(n)) for d, n in rows]


def volume_outcome(session: Session, c: Contract, keys: int, bdate: date | None) -> CheckOutcome | None:
    if not c.volume or bdate is None:
        return None
    return volume_check(c, keys, volume_history(session, c, bdate))


def conform(c: Contract, table: pa.Table) -> pa.Table:
    """Select contract columns in contract order and cast to contract types."""
    return table.select(c.column_names).cast(c.arrow_schema())


# --------------------------------------------------------------------------- ingestion
def run_ingestion(session: Session, ws: Workspace, source: str, as_of: date, trigger: RunTrigger,
                  simulation_id: str | None = None, profile: Profile | None = None,
                  remediation_execution_id: str | None = None) -> list[PipelineRun]:
    c = get_contract(source)
    pid = ingestion_pipeline_id(source)
    ledger = {b.batch_id: b for b in session.scalars(select(IngestedBatch).where(IngestedBatch.source == source))}
    candidates = []
    for f in ws.landed_batches(source):
        bid, bdate = f.stem, parse_batch_date(f.stem)
        if bdate and bdate > as_of:
            continue  # not yet delivered in business time
        h = file_hash(f)
        if bid in ledger and ledger[bid].content_hash == h:
            continue  # idempotent: identical batch already processed
        candidates.append((f, bid, bdate, h))

    runs: list[PipelineRun] = []
    for f, bid, bdate, h in candidates:
        def body(handle: RunHandle, f=f, bid=bid, bdate=bdate, h=h) -> None:
            _ingest_batch(session, ws, c, handle, f, bid, bdate, h, simulation_id)

        def make(attempt: int, retry_of: str | None, bid=bid, bdate=bdate) -> RunHandle:
            return _create_run(session, pid, trigger if attempt == 1 else RunTrigger.RETRY, batch_id=bid,
                               business_date=bdate, simulation_id=simulation_id, attempt=attempt,
                               retry_of=retry_of, remediation_execution_id=remediation_execution_id)

        runs.append(execute_with_retries(session, make, body).run)
        session.commit()

    if c.cadence == "daily" and profile is not None:
        runs.extend(_freshness(session, c, pid, as_of, runs, trigger, simulation_id, profile))
    session.commit()
    return runs


def _ingest_batch(session: Session, ws: Workspace, c: Contract, h: RunHandle, landed, bid: str,
                  bdate: date | None, content_hash: str, simulation_id: str | None) -> None:
    run = h.run
    arrived_at = datetime.fromtimestamp(landed.stat().st_mtime, tz=UTC)
    raw_path = ws.batch_file("raw", c.name, bid)
    ws.copy_atomic(landed, raw_path)
    h.log("INFO", "batch.written_raw", f"Landed batch copied to raw layer ({raw_path.name})",
          sha256=content_hash[:16], arrived_at=arrived_at)
    table = read_batch(raw_path)
    run.input_rows = table.num_rows

    t0 = time.perf_counter()
    outcomes, rejected = audit_batch(ws, c, table, bid)
    keys = key_count(c, table, ws, bid)
    vol = volume_outcome(session, c, keys, bdate)
    if vol is not None:
        outcomes.append(vol)
    persist_results(session, run, outcomes)
    h.log("INFO", "batch.audited", f"{len(outcomes)} contract checks executed in {(time.perf_counter() - t0) * 1000:.0f} ms",
          passed=run.checks_passed, failed=run.checks_failed, warned=run.checks_warned)
    for o in outcomes:
        if not o.passed:
            h.log("ERROR" if o.blocking_failure else "WARN", "check.failed", o.message, check_id=o.check_id)

    blocking = [o for o in outcomes if o.blocking_failure]
    ledger = session.scalar(select(IngestedBatch).where(IngestedBatch.source == c.name, IngestedBatch.batch_id == bid))
    if ledger is None:
        ledger = IngestedBatch(source=c.name, batch_id=bid, business_date=bdate, content_hash=content_hash,
                               status=BatchStatus.HELD, row_count=table.num_rows, run_id=run.id, arrived_at=arrived_at)
        session.add(ledger)
    ledger.content_hash, ledger.row_count, ledger.run_id = content_hash, table.num_rows, run.id
    ledger.key_count = keys
    ledger.arrived_at, ledger.processed_at = arrived_at, utcnow()

    if blocking:
        ledger.status, ledger.published_rows = BatchStatus.HELD, 0
        run.rejected_rows, run.output_rows = rejected, 0
        # a previously published version of this batch id must not linger
        stale = ws.batch_file("clean", c.name, bid)
        if stale.exists():
            stale.unlink()
        h.log("ERROR", "batch.held", f"Batch HELD in raw: {len(blocking)} blocking check(s) failed; not published",
              rows_failing=rejected)
        _refresh_asset_stats(session, ws, c)
        h.finish(RunStatus.FAILED, error="; ".join(o.message for o in blocking))
        session.flush()
        open_incidents_for_failures(session, run, outcomes, arrived_at=arrived_at, simulation_id=simulation_id)
    else:
        ws.publish(c.name, bid, conform(c, table))
        ledger.status, ledger.published_rows = BatchStatus.PUBLISHED, table.num_rows
        run.output_rows, run.rejected_rows = table.num_rows, 0
        h.log("INFO", "batch.published", f"Published {table.num_rows:,} rows to {c.clean_asset}")
        _refresh_asset_stats(session, ws, c)
        h.finish(RunStatus.SUCCESS)


def _refresh_asset_stats(session: Session, ws: Workspace, c: Contract) -> None:
    now = utcnow()
    src = session.get(Asset, c.source_asset)
    raw = session.get(Asset, c.raw_asset)
    clean = session.get(Asset, c.clean_asset)
    src.last_materialized_at = now
    raw.row_count = sum(b.row_count for b in session.scalars(select(IngestedBatch).where(IngestedBatch.source == c.name)))
    raw.last_materialized_at = now
    clean.row_count = ws.clean_row_count(c.name)
    if ws.clean_files(c.name):
        clean.last_materialized_at = now


def arrived_or_waived(session: Session, c: Contract) -> set[date]:
    """Business dates that count as delivered: every arrived batch plus human-waived gaps (D9).

    Shared by ingestion and remediation verification so the two can never disagree about a gap.
    """
    from orbit.models import FreshnessWaiver

    arrived = {d for (d,) in session.execute(select(IngestedBatch.business_date).where(
        IngestedBatch.source == c.name, IngestedBatch.business_date.is_not(None)))}
    return arrived | set(session.scalars(select(FreshnessWaiver.business_date).where(FreshnessWaiver.source == c.name)))


def _freshness(session: Session, c: Contract, pid: str, as_of: date, runs: list[PipelineRun],
               trigger: RunTrigger, simulation_id: str | None, profile: Profile) -> list[PipelineRun]:
    batches = session.scalars(select(IngestedBatch).where(IngestedBatch.source == c.name)).all()
    arrived = arrived_or_waived(session, c)
    last_ok = max((b for b in batches if b.status != BatchStatus.HELD), key=lambda b: b.business_date or date.min,
                  default=None)
    last = {"batch_id": last_ok.batch_id, "business_date": last_ok.business_date.isoformat(),
            "run_id": last_ok.run_id, "processed_at": last_ok.processed_at.isoformat()} if last_ok else None
    outcome = freshness_check(c, arrived, profile.start, as_of, last)
    if outcome.passed and not runs:
        return []  # nothing arrived and nothing was due
    if runs:
        target = runs[-1]
        persist_results(session, target, [outcome])
        if not outcome.passed:
            # the run that processed today's data can't be called successful if a due batch never arrived
            target.status = RunStatus.FAILED
            target.error_message = ((target.error_message + "; ") if target.error_message else "") + outcome.message
            session.flush()
            open_incidents_for_failures(session, target, [outcome], arrived_at=None, simulation_id=simulation_id)
        return []
    # nothing landed but a batch was due: record a FAILED freshness run
    h = _create_run(session, pid, trigger, business_date=as_of, simulation_id=simulation_id)
    h.start()
    h.log("WARN", "batch.not_found", f"No batch landed for {c.name} business date {as_of.isoformat()}")
    persist_results(session, h.run, [outcome])
    h.log("ERROR", "check.failed", outcome.message, check_id=outcome.check_id)
    h.finish(RunStatus.FAILED, error=outcome.message)
    session.flush()
    open_incidents_for_failures(session, h.run, [outcome], arrived_at=None, simulation_id=simulation_id)
    return [h.run]


# --------------------------------------------------------------------------- transformations
def run_transform(session: Session, ws: Workspace, t: TransformSpec, trigger: RunTrigger, as_of: date,
                  simulation_id: str | None = None, remediation_execution_id: str | None = None) -> PipelineRun:
    sql_path = get_settings().transformations_dir / t.sql_file

    def body(h: RunHandle) -> None:
        run = h.run
        con = duckdb.connect()
        try:
            ws.register_clean_views(con)
            ws.register_curated_views(con)
            run.input_rows = int(sum(con.execute(f"SELECT COUNT(*) FROM {i}").fetchall()[0][0] for i in t.inputs))
            h.log("INFO", "transform.inputs", f"Inputs: {', '.join(t.inputs)} ({run.input_rows:,} rows)")
            t0 = time.perf_counter()
            out = con.sql(sql_path.read_text(encoding="utf-8")).to_arrow_table()
            h.log("INFO", "transform.executed", f"{t.sql_file} executed in {(time.perf_counter() - t0) * 1000:.0f} ms",
                  output_rows=out.num_rows)
        finally:
            con.close()
        d = transform_row_count_check(t.output)
        rc = CheckOutcome(d.id, d.asset_id, d.check_type, None, d.severity, out.num_rows >= 1, float(out.num_rows),
                          1.0, 0 if out.num_rows else 1, out.num_rows,
                          f"{out.num_rows:,} rows produced" if out.num_rows else "Model produced no rows")
        persist_results(session, run, [rc])
        if not rc.passed:
            h.finish(RunStatus.FAILED, error=rc.message)
            session.flush()
            open_incidents_for_failures(session, run, [rc], arrived_at=None, simulation_id=simulation_id)
            return
        from orbit.services.generator import write_parquet

        write_parquet(out, ws.curated(t.output))
        run.output_rows = out.num_rows
        now = utcnow()
        for aid in (t.pipeline_id, t.output):
            a = session.get(Asset, aid)
            a.last_materialized_at = now
            if aid == t.output:
                a.row_count = out.num_rows
        h.finish(RunStatus.SUCCESS)

    def make(attempt: int, retry_of: str | None) -> RunHandle:
        return _create_run(session, t.pipeline_id, trigger if attempt == 1 else RunTrigger.RETRY,
                           business_date=as_of, simulation_id=simulation_id, attempt=attempt, retry_of=retry_of,
                           remediation_execution_id=remediation_execution_id)

    h = execute_with_retries(session, make, body)
    session.commit()
    return h.run
