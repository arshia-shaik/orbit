"""Controlled remediation: allow-listed templates, isolated validation, human approval.

Lifecycle of a plan::

    PROPOSED ──validate──▶ VALIDATED ──approve──▶ APPROVED ──execute──▶ SUCCEEDED
        │                    │  └──reject──▶ REJECTED                 └─▶ FAILED (rolled back)
        └──────────────▶ VALIDATION_FAILED

Safety properties (each enforced here, server-side, and covered by tests):

* **Allow-list only.** Remediation is one of four deterministic templates. No model
  output is ever executed; the LLM can only *explain*.
* **Isolation.** Validation runs the template on a copy under ``remediation/<plan_id>``
  and re-runs every contract check on the result. Nothing in ``clean`` changes.
* **No silent data loss.** Every input row is accounted for as kept, quarantined,
  collapsed (exact duplicate), or already-published; the books must balance.
* **Tamper / staleness guard.** The raw batch hash and the candidate hash are pinned at
  validation; approval and execution refuse to proceed if either changed.
* **Approval gate.** Execution requires an APPROVED plan; approval requires VALIDATED.
* **Idempotency.** One execution per plan (unique constraint); repeated execute calls
  return the original execution instead of re-applying.
* **Verification + rollback.** After publishing, the partition is re-audited from disk
  and downstream models are rebuilt; any failure restores the previous state.
"""

from __future__ import annotations

import logging
import re
import shutil
from dataclasses import dataclass
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from orbit.models import (
    BatchStatus,
    CheckType,
    ExecutionStatus,
    Incident,
    IncidentCategory,
    IncidentEvidence,
    IncidentStatus,
    IngestedBatch,
    PlanStatus,
    RemediationExecution,
    RemediationPlan,
    RemediationTemplate,
    RunStatus,
    RunTrigger,
    utcnow,
)
from orbit.services import audit
from orbit.services.catalog import TRANSFORMS
from orbit.services.contracts import Contract, get_contract
from orbit.services.generator import daily_batch_id, file_hash, parse_batch_date, write_parquet
from orbit.services.incidents import transition
from orbit.services.lineage import load_graph
from orbit.services.orchestrator import PLATFORM_LOCK, profile
from orbit.services.pipelines import (
    arrived_or_waived,
    audit_batch,
    conform,
    key_count,
    new_id,
    run_ingestion,
    run_transform,
    volume_outcome,
)
from orbit.services.quality import CheckOutcome, define_checks, freshness_check, invalid_row_predicate
from orbit.services.workspace import Workspace, read_batch

log = logging.getLogger("orbit.remediation")

MAX_QUARANTINE_RATIO = 0.5  # never auto-quarantine more than half a batch
T = RemediationTemplate


class RemediationError(Exception):
    """Business-rule violation (maps to HTTP 409)."""


@dataclass
class Recommendation:
    template: RemediationTemplate | None
    params: dict[str, Any]
    title: str
    rationale: str
    feasibility: dict[str, Any]


# --------------------------------------------------------------------------- recommendation
def recommend(session: Session, inc: Incident, ws: Workspace | None = None) -> Recommendation:
    """Deterministically choose a safe template for an incident, or explain why none applies."""
    ws = ws or Workspace()
    source = inc.asset_id.removesuffix("_raw")
    cat = IncidentCategory(inc.category)
    ratio = float(inc.impact.get("failure_ratio", 0))
    base = {"source": source, "batch_id": inc.batch_id}

    if cat == IncidentCategory.MISSING_BATCH:
        missing = _missing_dates(session, inc)
        available = [d for d in missing if ws.batch_file("archive", source, daily_batch_id(source, _d(d))).exists()]
        feas = {"missing_business_dates": missing, "retained_upstream": available}
        if missing and available == missing:
            return Recommendation(T.REPLAY_BATCH, {**base, "batch_ids": [daily_batch_id(source, _d(d)) for d in missing]},
                                  f"Replay {len(missing)} missing batch(es) from the upstream archive",
                                  "The upstream system still retains the undelivered batch. Re-delivering it through the "
                                  "normal ingestion path is idempotent and subject to every contract check.", feas)
        return Recommendation(None, base, "Manual review required",
                              "The missing batch is not retained upstream, so there is nothing safe to replay. "
                              "The source owner must re-export it.", feas)

    raw_path = ws.batch_file("raw", source, inc.batch_id or "")
    if not inc.batch_id or not raw_path.exists():
        return Recommendation(None, base, "Manual review required", "No held batch is available to remediate.", {})

    if cat == IncidentCategory.VOLUME_ANOMALY:
        c = get_contract(source)
        archived = ws.batch_file("archive", source, inc.batch_id)
        held_keys = key_count(c, read_batch(raw_path), ws, inc.batch_id)
        feas: dict[str, Any] = {"held_keys": held_keys, "archive_keys": None, "archive_in_range": False}
        if archived.exists() and file_hash(archived) != file_hash(raw_path):
            akeys = key_count(c, read_batch(archived), ws, inc.batch_id)
            vo = volume_outcome(session, c, akeys, inc.business_date)
            feas.update(archive_keys=akeys, archive_in_range=bool(vo and vo.passed),
                        expected=vo and [vo.details.get("expected_low"), vo.details.get("expected_high")])
            if vo and vo.passed:
                return Recommendation(T.REPLAY_BATCH, {**base, "batch_ids": [inc.batch_id]},
                                      "Replay the complete export from the upstream archive",
                                      f"The held batch has {held_keys:,} keys; the upstream archive retains a version with "
                                      f"{akeys:,}, which is back inside the expected range. Re-delivering it goes through "
                                      "the normal ingestion path, so every contract check and the volume check run again.",
                                      feas)
        return Recommendation(None, base, "Manual review required",
                              "Rows that were never delivered cannot be reconstructed, and no complete version of this "
                              "batch is retained upstream. Ask the source owner to re-export it, or, if the volume is "
                              "genuine (holiday, outage), resolve manually with a note.", feas)

    if cat == IncidentCategory.SCHEMA_DRIFT:
        c = get_contract(source)
        table = read_batch(raw_path)
        feas = schema_cast_feasibility(c, table)
        if feas["castable"]:
            return Recommendation(T.SAFE_TYPE_CAST, {**base, "casts": feas["casts"]},
                                  "Cast drifted columns back to their contract types",
                                  "Every drifted value converts losslessly to the contract type (round-trip verified), "
                                  "so the cast cannot change meaning. All contract checks re-run on the cast batch.", feas)
        return Recommendation(None, base, "Manual review required",
                              "Drifted values cannot be converted to the contract type without guessing "
                              f"({feas['non_castable_values']} non-castable values, e.g. {feas['examples']}). "
                              "Mapping legacy identifiers is a business decision; ORBIT will not guess.", feas)

    if cat == IncidentCategory.DUPLICATE_KEYS:
        return Recommendation(T.DEDUPLICATE, base, "Deduplicate on the primary key",
                              "Deterministic rule: collapse byte-identical copies to one row; drop rows that are exact "
                              "replays of already-published data; quarantine every key whose copies disagree "
                              "(no winner is guessed).", {})

    if cat in (IncidentCategory.NULL_RATE_ANOMALY, IncidentCategory.REFERENTIAL_INTEGRITY,
               IncidentCategory.INVALID_VALUES):
        feas = {"failure_ratio": ratio, "max_quarantine_ratio": MAX_QUARANTINE_RATIO}
        if ratio > MAX_QUARANTINE_RATIO:
            return Recommendation(None, base, "Manual review required",
                                  f"{ratio:.0%} of the batch is invalid — above the {MAX_QUARANTINE_RATIO:.0%} automatic "
                                  "quarantine limit. Publishing the remainder would misrepresent the day.", feas)
        return Recommendation(T.QUARANTINE_INVALID, base, "Quarantine invalid records and publish the rest",
                              f"Rows violating the failed checks ({ratio:.1%} of the batch) are moved to the quarantine "
                              "layer with a reason code; the remaining rows are re-validated before publishing.", feas)

    return Recommendation(None, base, "Manual review required", "No safe automated template for this category.", {})


def _d(s: str):
    from datetime import date

    return date.fromisoformat(s)


def _missing_dates(session: Session, inc: Incident) -> list[str]:
    ev = session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id,
                                                        IncidentEvidence.kind == "FAILED_CHECK")).all()
    for e in ev:
        if e.payload.get("missing_business_dates"):
            return list(e.payload["missing_business_dates"])
    return []


_INT_RE = re.compile(r"^-?[1-9]\d*$|^0$")


def schema_cast_feasibility(c: Contract, table: pa.Table) -> dict[str, Any]:
    from orbit.services.contracts import arrow_to_logical

    casts, problems, examples = [], 0, []
    structural = False
    observed = {f.name: arrow_to_logical(f.type) for f in table.schema}
    if set(observed) != set(c.column_names):
        structural = True
    for col in c.columns:
        obs = observed.get(col.name)
        if obs is None or obs == col.type:
            continue
        if obs == "VARCHAR" and col.type == "BIGINT":
            vals = table.column(col.name).to_pylist()
            bad = [v for v in vals if v is not None and not _INT_RE.match(v)]
            problems += len(bad)
            examples += bad[:3]
            casts.append({"column": col.name, "from": obs, "to": col.type, "rows": len(vals), "non_castable": len(bad)})
        else:
            structural = True
            casts.append({"column": col.name, "from": obs, "to": col.type, "unsupported": True})
    return {"castable": bool(casts) and not structural and problems == 0, "casts": casts,
            "non_castable_values": problems, "examples": examples[:3], "structural_change": structural}


# --------------------------------------------------------------------------- proposal
def propose(session: Session, inc: Incident, rec: Recommendation, investigation_id: str | None,
            actor: str) -> RemediationPlan | None:
    for old in session.scalars(select(RemediationPlan).where(
            RemediationPlan.incident_id == inc.id, RemediationPlan.status.in_([PlanStatus.PROPOSED,
                                                                              PlanStatus.VALIDATION_FAILED]))):
        old.status = PlanStatus.SUPERSEDED
    if rec.template is None:
        return None
    plan = RemediationPlan(id=new_id("rem"), incident_id=inc.id, investigation_id=investigation_id,
                           template=rec.template, status=PlanStatus.PROPOSED, title=rec.title, rationale=rec.rationale,
                           params=rec.params, proposed_by=actor)
    session.add(plan)
    session.flush()
    audit.record(session, actor=actor, action="remediation.proposed", entity_type="remediation_plan",
                 entity_id=plan.id, incident_id=inc.id, message=f"{rec.template}: {rec.title}")
    return plan


# --------------------------------------------------------------------------- templates
def _apply_template(con: duckdb.DuckDBPyConnection, c: Contract, plan: RemediationPlan,
                    failed_check_ids: set[str]) -> tuple[pa.Table, pa.Table, dict[str, int]]:
    """Return (candidate, quarantine, accounting). ``batch`` and ``<x>_clean`` views must be registered."""
    cols = ", ".join(f'"{n}"' for n in c.column_names)
    pk = f'"{c.primary_key}"'
    total = con.execute("SELECT COUNT(*) FROM batch").fetchall()[0][0]
    tpl = RemediationTemplate(plan.template)

    if tpl == T.QUARANTINE_INVALID:
        defs = [d for d in define_checks(c) if d.id in failed_check_ids]
        preds: list[tuple[str, str]] = []
        for d in defs:
            p = invalid_row_predicate(c, d) if d.check_type != CheckType.NULL_RATE else f'"{d.column}" IS NULL'
            if p:
                preds.append((d.id, p))
        if not preds:
            raise RemediationError("no row-level predicate available for the failed checks")
        any_bad = " OR ".join(f"({p})" for _, p in preds)
        reason = "CASE " + " ".join(f"WHEN {p} THEN '{cid}'" for cid, p in preds) + " END"
        cand = con.execute(f"SELECT {cols} FROM batch WHERE NOT ({any_bad}) ORDER BY {pk}").to_arrow_table()
        quar = con.execute(f"SELECT {cols}, {reason} AS _quarantine_reason FROM batch WHERE {any_bad} "
                           f"ORDER BY {pk}").to_arrow_table()
        acct = {"input_rows": total, "kept_rows": cand.num_rows, "quarantined_rows": quar.num_rows}

    elif tpl == T.DEDUPLICATE:
        clean = f"{c.name}_clean"
        con.execute(f"CREATE TEMP TABLE d AS SELECT DISTINCT {cols} FROM batch")
        con.execute(f"CREATE TEMP TABLE conflict_keys AS SELECT {pk} FROM d GROUP BY 1 HAVING COUNT(*) > 1")
        con.execute(f"CREATE TEMP TABLE replay AS SELECT {cols} FROM d INTERSECT SELECT {cols} FROM {clean}")
        q1 = (f"SELECT {cols}, 'conflicting_duplicate_in_batch' AS _quarantine_reason FROM batch "
              f"WHERE {pk} IN (SELECT {pk} FROM conflict_keys)")
        q2 = (f"SELECT *, 'conflicts_with_published_row' AS _quarantine_reason FROM ("
              f"SELECT {cols} FROM d WHERE {pk} NOT IN (SELECT {pk} FROM conflict_keys) "
              f"AND {pk} IN (SELECT {pk} FROM {clean}) EXCEPT SELECT {cols} FROM replay)")
        quar = con.execute(f"{q1} UNION ALL {q2} ORDER BY 1").to_arrow_table()
        cand = con.execute(
            f"SELECT {cols} FROM d WHERE {pk} NOT IN (SELECT {pk} FROM conflict_keys) "
            f"AND {pk} NOT IN (SELECT {pk} FROM {clean}) ORDER BY {pk}").to_arrow_table()
        distinct = con.execute("SELECT COUNT(*) FROM d").fetchall()[0][0]
        replayed = con.execute(f"SELECT COUNT(*) FROM replay WHERE {pk} NOT IN (SELECT {pk} FROM conflict_keys)").fetchall()[0][0]
        conflict_rows_in_d = con.execute(f"SELECT COUNT(*) FROM d WHERE {pk} IN (SELECT {pk} FROM conflict_keys)").fetchall()[0][0]
        conflict_rows_batch = con.execute(f"SELECT COUNT(*) FROM batch WHERE {pk} IN (SELECT {pk} FROM conflict_keys)").fetchall()[0][0]
        acct = {
            "input_rows": total,
            "kept_rows": cand.num_rows,
            "quarantined_rows": quar.num_rows,
            # exact copies collapsed (excluding copies of conflicting keys, which are all quarantined)
            "collapsed_exact_duplicates": (total - conflict_rows_batch) - (distinct - conflict_rows_in_d),
            "dropped_already_published": replayed,
        }

    elif tpl == T.SAFE_TYPE_CAST:
        select_parts = []
        cast_cols = {x["column"]: x["to"] for x in plan.params.get("casts", [])}
        for n in c.column_names:
            if n in cast_cols:
                select_parts.append(f'CAST("{n}" AS {cast_cols[n]}) AS "{n}"')
            else:
                select_parts.append(f'"{n}"')
        # round-trip guard: refuse if any value would change representation
        for n in cast_cols:
            lossy = con.execute(
                f'SELECT COUNT(*) FROM batch WHERE "{n}" IS NOT NULL AND (TRY_CAST("{n}" AS {cast_cols[n]}) IS NULL '
                f'OR CAST(TRY_CAST("{n}" AS {cast_cols[n]}) AS VARCHAR) <> "{n}")').fetchall()[0][0]
            if lossy:
                raise RemediationError(f"{lossy} values in `{n}` are not losslessly castable to {cast_cols[n]}")
        cand = con.execute(f"SELECT {', '.join(select_parts)} FROM batch ORDER BY {pk}").to_arrow_table()
        quar = pa.table({})
        acct = {"input_rows": total, "kept_rows": cand.num_rows, "quarantined_rows": 0}
    else:
        raise RemediationError(f"template {tpl} is not row-transforming")

    accounted = sum(v for k, v in acct.items() if k != "input_rows")
    acct["balanced"] = accounted == total
    if not acct["balanced"]:
        raise RemediationError(f"row accounting does not balance: {acct}")
    return cand, quar, acct


def _summarise(outcomes: list[CheckOutcome]) -> dict[str, Any]:
    return {
        "checks_run": len(outcomes),
        "blocking_failures": [o.check_id for o in outcomes if o.blocking_failure],
        "warnings": [o.check_id for o in outcomes if not o.passed and not o.blocking_failure],
        "results": [{"check_id": o.check_id, "passed": o.passed, "severity": o.severity, "message": o.message,
                     "failed_rows": o.failed_rows, "observed_value": o.observed_value} for o in outcomes],
    }


# --------------------------------------------------------------------------- validate
def validate(session: Session, plan_id: str, actor: str, ws: Workspace | None = None) -> RemediationPlan:
    ws = ws or Workspace()
    with PLATFORM_LOCK:
        plan = _plan(session, plan_id)
        inc = session.get(Incident, plan.incident_id)
        if plan.status != PlanStatus.PROPOSED:
            raise RemediationError(f"plan {plan.id} is {plan.status}; only PROPOSED plans can be validated")
        transition(session, inc, IncidentStatus.VALIDATING, actor, f"Validating {plan.template} in isolation")
        plan.status = PlanStatus.VALIDATING
        session.commit()
        try:
            result = _validate_in_isolation(session, plan, inc, ws)
        except Exception as exc:  # fail closed: any validation error blocks execution
            log.warning("validation of %s failed: %s", plan.id, exc)
            session.rollback()
            plan, inc = _plan(session, plan_id), session.get(Incident, plan.incident_id)
            result = {"passed": False, "error": f"{type(exc).__name__}: {exc}"}
        plan.validation = _json(result)
        plan.validated_at = utcnow()
        if result["passed"]:
            plan.status = PlanStatus.VALIDATED
            transition(session, inc, IncidentStatus.AWAITING_APPROVAL, actor,
                       "Isolated validation passed every blocking check; awaiting human approval")
        else:
            plan.status = PlanStatus.VALIDATION_FAILED
            transition(session, inc, IncidentStatus.MANUAL_REVIEW, actor,
                       "Isolated validation failed — execution blocked: " + (result.get("error") or
                                                                             ", ".join(result["after"]["blocking_failures"])))
        audit.record(session, actor=actor, action="remediation.validated", entity_type="remediation_plan",
                     entity_id=plan.id, incident_id=inc.id, message=f"validation {'passed' if result['passed'] else 'failed'}",
                     payload={"passed": result["passed"]})
        session.commit()
        return plan


def _validate_in_isolation(session: Session, plan: RemediationPlan, inc: Incident, ws: Workspace) -> dict[str, Any]:
    source = plan.params["source"]
    c = get_contract(source)
    work = ws.remediation(plan.id)
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)

    if plan.template == T.REPLAY_BATCH:
        per_batch, ok = [], True
        for bid in plan.params["batch_ids"]:
            src = ws.batch_file("archive", source, bid)
            if not src.exists():
                raise RemediationError(f"archived batch {bid} not found upstream")
            iso = work / f"{bid}.parquet"
            shutil.copyfile(src, iso)
            iso_table = read_batch(iso)
            outcomes, rejected = audit_batch(ws, c, iso_table, bid)
            vo = volume_outcome(session, c, key_count(c, iso_table, ws, bid), parse_batch_date(bid))
            if vo is not None:
                outcomes.append(vo)  # a replay must also be back in the expected volume range
            s = _summarise(outcomes)
            ok = ok and not s["blocking_failures"]
            per_batch.append({"batch_id": bid, "rows": pq.ParquetFile(iso).metadata.num_rows,
                              "sha256": file_hash(iso), "after": s})
        plan.input_hash = "|".join(b["sha256"] for b in per_batch)
        return {"passed": ok, "template": plan.template, "isolated_path": work.as_posix(), "batches": per_batch,
                "before": {"blocking_failures": [inc.check_id], "missing_batches": plan.params["batch_ids"]},
                "after": {"blocking_failures": [f for b in per_batch for f in b["after"]["blocking_failures"]],
                          "checks_run": sum(b["after"]["checks_run"] for b in per_batch)},
                "accounting": {"input_rows": sum(b["rows"] for b in per_batch),
                               "kept_rows": sum(b["rows"] for b in per_batch), "balanced": True}}

    raw = ws.batch_file("raw", source, plan.params["batch_id"])
    raw_hash = file_hash(raw)
    shutil.copyfile(raw, work / "input.parquet")
    table = read_batch(work / "input.parquet")
    before, _ = audit_batch(ws, c, table, plan.params["batch_id"])
    failed_ids = {o.check_id for o in before if o.blocking_failure}
    con = duckdb.connect()
    try:
        con.register("batch", table)
        ws.register_clean_views(con, exclude_batch=(source, plan.params["batch_id"]))
        cand, quar, acct = _apply_template(con, c, plan, failed_ids)
    finally:
        con.close()
    cand = conform(c, cand)
    cand_hash = write_parquet(cand, work / "candidate.parquet")
    if quar.num_columns:
        write_parquet(quar, work / "quarantine.parquet")
    after, _ = audit_batch(ws, c, cand, plan.params["batch_id"])
    plan.input_hash = raw_hash
    plan.params = {**plan.params, "candidate_sha256": cand_hash}
    a = _summarise(after)
    return {
        "passed": not a["blocking_failures"] and acct["balanced"],
        "template": plan.template,
        "isolated_path": work.as_posix(),
        "before": {**_summarise(before), "rows": table.num_rows},
        "after": {**a, "rows": cand.num_rows},
        "accounting": acct,
        "quarantine_preview": quar.slice(0, 5).to_pylist() if quar.num_columns else [],
        "raw_sha256": raw_hash,
        "candidate_sha256": cand_hash,
    }


# --------------------------------------------------------------------------- approve / reject
def approve(session: Session, plan_id: str, actor: str, comment: str | None, ws: Workspace | None = None) -> RemediationPlan:
    ws = ws or Workspace()
    with PLATFORM_LOCK:
        plan = _plan(session, plan_id)
        inc = session.get(Incident, plan.incident_id)
        if plan.status != PlanStatus.VALIDATED:
            raise RemediationError(f"plan {plan.id} is {plan.status}; only VALIDATED plans can be approved")
        if inc.status != IncidentStatus.AWAITING_APPROVAL:
            raise RemediationError(f"incident {inc.id} is {inc.status}, not AWAITING_APPROVAL")
        _assert_inputs_unchanged(plan, ws)
        plan.status, plan.decided_by, plan.decided_at, plan.decision_comment = PlanStatus.APPROVED, actor, utcnow(), comment
        audit.record(session, actor=actor, action="remediation.approved", entity_type="remediation_plan",
                     entity_id=plan.id, incident_id=inc.id, message=comment or "approved")
        session.commit()
        return plan


def reject(session: Session, plan_id: str, actor: str, reason: str) -> RemediationPlan:
    with PLATFORM_LOCK:
        plan = _plan(session, plan_id)
        inc = session.get(Incident, plan.incident_id)
        if plan.status not in (PlanStatus.VALIDATED, PlanStatus.PROPOSED):
            raise RemediationError(f"plan {plan.id} is {plan.status}; cannot reject")
        plan.status, plan.decided_by, plan.decided_at, plan.decision_comment = PlanStatus.REJECTED, actor, utcnow(), reason
        transition(session, inc, IncidentStatus.MANUAL_REVIEW, actor, f"Remediation rejected: {reason}")
        audit.record(session, actor=actor, action="remediation.rejected", entity_type="remediation_plan",
                     entity_id=plan.id, incident_id=inc.id, message=reason)
        session.commit()
        return plan


def _assert_inputs_unchanged(plan: RemediationPlan, ws: Workspace) -> None:
    source = plan.params["source"]
    if plan.template == T.REPLAY_BATCH:
        current = "|".join(file_hash(ws.batch_file("archive", source, b)) for b in plan.params["batch_ids"])
    else:
        current = file_hash(ws.batch_file("raw", source, plan.params["batch_id"]))
        cand = ws.remediation(plan.id) / "candidate.parquet"
        if not cand.exists() or file_hash(cand) != plan.params.get("candidate_sha256"):
            raise RemediationError("validated candidate is missing or was modified after validation; re-validate")
    if current != plan.input_hash:
        raise RemediationError("input batch changed since validation; re-validate the plan")


# --------------------------------------------------------------------------- execute
def execute(session: Session, plan_id: str, actor: str, idempotency_key: str | None = None,
            ws: Workspace | None = None) -> tuple[RemediationExecution, bool]:
    """Apply an approved plan. Returns (execution, replayed) — replayed=True for repeat calls."""
    ws = ws or Workspace()
    with PLATFORM_LOCK:
        plan = _plan(session, plan_id)
        existing = session.scalar(select(RemediationExecution).where(RemediationExecution.plan_id == plan.id))
        if existing:
            return existing, True
        if idempotency_key:
            other = session.scalar(select(RemediationExecution).where(
                RemediationExecution.idempotency_key == idempotency_key))
            if other:
                raise RemediationError("idempotency key already used for a different plan")
        if plan.status != PlanStatus.APPROVED:
            raise RemediationError(f"plan {plan.id} is {plan.status}; execution requires an APPROVED plan")
        inc = session.get(Incident, plan.incident_id)
        _assert_inputs_unchanged(plan, ws)

        ex = RemediationExecution(id=new_id("exe"), plan_id=plan.id, idempotency_key=idempotency_key or f"plan:{plan.id}",
                                  status=ExecutionStatus.RUNNING, initiated_by=actor, steps=[])
        session.add(ex)
        try:
            session.flush()
        except IntegrityError:
            session.rollback()
            return session.scalar(select(RemediationExecution).where(RemediationExecution.plan_id == plan_id)), True
        plan.status = PlanStatus.EXECUTING
        transition(session, inc, IncidentStatus.REMEDIATING, actor, f"Executing {plan.template} ({ex.id})")
        session.commit()

        steps: list[dict[str, Any]] = []

        def step(name: str, detail: str, **data: Any) -> None:
            steps.append({"step": name, "detail": detail, "at": utcnow().isoformat(), **_json(data)})
            ex.steps = list(steps)
            audit.record(session, actor=audit.REMEDIATOR, action=f"remediation.{name}", entity_type="remediation_execution",
                         entity_id=ex.id, incident_id=inc.id, message=detail)
            session.commit()

        backup = _backup(ws, plan)
        step("backup", "Snapshotted current clean partitions for rollback", files=[b.name for b in backup])
        try:
            replay_runs = _apply(session, ws, plan, ex, step)
            transition(session, inc, IncidentStatus.VERIFYING, audit.REMEDIATOR, "Verifying final state")
            session.commit()
            verification = _verify(session, ws, plan, replay_runs)
            ex.verification = _json(verification)
            if not verification["passed"]:
                raise RemediationError("verification failed: " + "; ".join(verification["failures"]))
            step("verified", "Published data re-audited from disk and downstream models rebuilt successfully")
            ex.status, ex.finished_at = ExecutionStatus.SUCCEEDED, utcnow()
            plan.status = PlanStatus.SUCCEEDED
            inc.resolution_note = f"Resolved by {plan.template} ({ex.id}), approved by {plan.decided_by}"
            transition(session, inc, IncidentStatus.RESOLVED, audit.REMEDIATOR, inc.resolution_note)
            session.commit()
        except Exception as exc:  # roll back and record; never leave a half-applied remediation
            log.exception("remediation %s failed; rolling back", ex.id)
            session.rollback()
            ex = session.get(RemediationExecution, ex.id)
            plan = session.get(RemediationPlan, plan.id)
            inc = session.get(Incident, inc.id)
            _rollback(session, ws, plan, backup)
            ex.steps = steps + [{"step": "rolled_back", "detail": f"{type(exc).__name__}: {exc}", "at": utcnow().isoformat()}]
            ex.status, ex.finished_at, ex.error_message = ExecutionStatus.ROLLED_BACK, utcnow(), str(exc)
            plan.status = PlanStatus.FAILED
            if inc.status == IncidentStatus.REMEDIATING or inc.status == IncidentStatus.VERIFYING:
                transition(session, inc, IncidentStatus.FAILED_REMEDIATION, audit.REMEDIATOR,
                           f"Remediation failed and was rolled back: {exc}")
            for t in TRANSFORMS:  # restore downstream models to the pre-remediation inputs
                run_transform(session, ws, t, RunTrigger.REMEDIATION, inc.business_date or profile().start,
                              remediation_execution_id=ex.id)
            session.commit()
        return ex, False


def _backup(ws: Workspace, plan: RemediationPlan) -> list:
    out = []
    bdir = ws.remediation(plan.id) / "backup"
    bdir.mkdir(parents=True, exist_ok=True)
    for bid in plan.params.get("batch_ids") or [plan.params["batch_id"]]:
        f = ws.batch_file("clean", plan.params["source"], bid)
        if f.exists():
            shutil.copyfile(f, bdir / f.name)
            out.append(bdir / f.name)
    return out


def _rollback(session: Session, ws: Workspace, plan: RemediationPlan, backup: list) -> None:
    source = plan.params["source"]
    names = {b.name for b in backup}
    for bid in plan.params.get("batch_ids") or [plan.params["batch_id"]]:
        f = ws.batch_file("clean", source, bid)
        if f.name in names:
            shutil.copyfile(ws.remediation(plan.id) / "backup" / f.name, f)
        elif f.exists():
            f.unlink()
        q = ws.batch_file("quarantine", source, bid)
        if q.exists() and plan.template != T.REPLAY_BATCH:
            q.unlink()
        led = session.scalar(select(IngestedBatch).where(IngestedBatch.source == source, IngestedBatch.batch_id == bid))
        if led is not None and plan.template != T.REPLAY_BATCH:
            led.status, led.published_rows, led.quarantined_rows = BatchStatus.HELD, 0, 0
    session.flush()


def _apply(session: Session, ws: Workspace, plan: RemediationPlan, ex: RemediationExecution, step) -> list:
    source = plan.params["source"]
    inc = session.get(Incident, plan.incident_id)
    as_of = inc.business_date or profile().start
    runs = []
    if plan.template == T.REPLAY_BATCH:
        for bid in plan.params["batch_ids"]:
            ws.copy_atomic(ws.batch_file("archive", source, bid), ws.batch_file("landing", source, bid))
        step("redelivered", f"Re-delivered {len(plan.params['batch_ids'])} batch(es) from upstream archive to landing")
        state_date = _current_business_date(session) or as_of
        runs = run_ingestion(session, ws, source, state_date, RunTrigger.REMEDIATION, profile=profile(),
                             remediation_execution_id=ex.id)
        step("ingested", f"Ingestion replayed through the normal contract gate ({len(runs)} run(s))",
             runs=[{"id": r.id, "status": r.status} for r in runs])
    else:
        bid = plan.params["batch_id"]
        work = ws.remediation(plan.id)
        cand = read_batch(work / "candidate.parquet")
        ws.publish(source, bid, cand)
        quarantined = 0
        if (work / "quarantine.parquet").exists():
            q = read_batch(work / "quarantine.parquet")
            ws.write_quarantine(source, bid, q)
            quarantined = q.num_rows
        led = session.scalar(select(IngestedBatch).where(IngestedBatch.source == source, IngestedBatch.batch_id == bid))
        led.status, led.published_rows, led.quarantined_rows = BatchStatus.REMEDIATED, cand.num_rows, quarantined
        step("published", f"Published {cand.num_rows:,} rows to clean/{source}; {quarantined:,} rows quarantined",
             published_rows=cand.num_rows, quarantined_rows=quarantined)
        from orbit.models import Asset

        session.get(Asset, f"{source}_clean").row_count = ws.clean_row_count(source)
    # replay only the models downstream of the repaired asset
    graph = load_graph(session)
    downstream = set(graph.downstream(f"{source}_clean"))
    for t in TRANSFORMS:
        if t.pipeline_id in downstream:
            runs.append(run_transform(session, ws, t, RunTrigger.REMEDIATION, as_of, remediation_execution_id=ex.id))
    step("replayed", "Rebuilt downstream models: " + ", ".join(r.pipeline_id for r in runs if r.pipeline_id.startswith("build_")),
         runs=[{"id": r.id, "pipeline_id": r.pipeline_id, "status": r.status} for r in runs])
    return runs


def _current_business_date(session: Session):
    from orbit.services.orchestrator import workspace_state

    st = workspace_state(session)
    return st.business_date if st else None


def _verify(session: Session, ws: Workspace, plan: RemediationPlan, runs: list) -> dict[str, Any]:
    source = plan.params["source"]
    c = get_contract(source)
    failures: list[str] = []
    checks: list[dict[str, Any]] = []
    for bid in plan.params.get("batch_ids") or [plan.params["batch_id"]]:
        f = ws.batch_file("clean", source, bid)
        if not f.exists():
            failures.append(f"{bid} is not published")
            continue
        outcomes, _ = audit_batch(ws, c, read_batch(f), bid)
        s = _summarise(outcomes)
        checks.append({"batch_id": bid, **s})
        failures += [f"{bid}: {x}" for x in s["blocking_failures"]]
    if plan.template == T.REPLAY_BATCH:
        as_of = _current_business_date(session) or profile().start
        last = None
        fo = freshness_check(c, arrived_or_waived(session, c), profile().start, as_of, last)
        checks.append({"freshness": fo.message, "passed": fo.passed})
        if not fo.passed:
            failures.append(fo.message)
    for r in runs:
        if r.status != RunStatus.SUCCESS:
            failures.append(f"run {r.id} ({r.pipeline_id}) ended {r.status}")
    return {"passed": not failures, "failures": failures, "checks": checks,
            "downstream_runs": [{"id": r.id, "pipeline_id": r.pipeline_id, "status": r.status} for r in runs]}


# --------------------------------------------------------------------------- helpers
def _plan(session: Session, plan_id: str) -> RemediationPlan:
    plan = session.get(RemediationPlan, plan_id)
    if plan is None:
        raise LookupError(f"remediation plan {plan_id} not found")
    return plan


def _json(v: Any) -> Any:
    from orbit.services.incidents import _jsonable

    return _jsonable(v)
