"""Incident detection, severity classification and the lifecycle state machine.

The state machine is enforced server-side: every status change goes through
:func:`transition`, which rejects any edge not in ``TRANSITIONS`` and writes an audit
event. The UI cannot skip safety gates (e.g. jump from DETECTED to RESOLVED).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from orbit.models import (
    Asset,
    CheckType,
    Incident,
    IncidentCategory,
    IncidentEvidence,
    IncidentStatus,
    PipelineRun,
    Severity,
    utcnow,
)
from orbit.services import audit
from orbit.services.lineage import OPEN_STATUSES, compute_impact, load_graph
from orbit.services.quality import CheckOutcome

S = IncidentStatus

TRANSITIONS: dict[IncidentStatus, set[IncidentStatus]] = {
    S.DETECTED: {S.INVESTIGATING},
    S.INVESTIGATING: {S.REMEDIATION_PROPOSED, S.MANUAL_REVIEW},
    S.REMEDIATION_PROPOSED: {S.VALIDATING, S.MANUAL_REVIEW, S.INVESTIGATING},
    S.VALIDATING: {S.AWAITING_APPROVAL, S.MANUAL_REVIEW, S.REMEDIATION_PROPOSED},
    S.AWAITING_APPROVAL: {S.REMEDIATING, S.REMEDIATION_PROPOSED, S.MANUAL_REVIEW},
    S.REMEDIATING: {S.VERIFYING, S.FAILED_REMEDIATION},
    S.VERIFYING: {S.RESOLVED, S.FAILED_REMEDIATION},
    S.FAILED_REMEDIATION: {S.INVESTIGATING, S.REMEDIATION_PROPOSED, S.MANUAL_REVIEW},
    S.MANUAL_REVIEW: {S.INVESTIGATING, S.RESOLVED},
    S.RESOLVED: set(),
}


class InvalidTransition(Exception):
    def __init__(self, incident_id: str, current: str, target: str):
        super().__init__(f"{incident_id}: transition {current} → {target} is not allowed")
        self.current, self.target = current, target


def can_transition(current: str, target: str) -> bool:
    return IncidentStatus(target) in TRANSITIONS[IncidentStatus(current)]


def transition(session: Session, inc: Incident, target: IncidentStatus, actor: str, message: str = "",
               payload: dict | None = None) -> None:
    if not can_transition(inc.status, target):
        raise InvalidTransition(inc.id, inc.status, target)
    previous = inc.status
    inc.status = target
    if target == S.RESOLVED:
        inc.resolved_at = utcnow()
    audit.record(session, actor=actor, action="incident.status_changed", entity_type="incident", entity_id=inc.id,
                 incident_id=inc.id, simulation_id=inc.simulation_id,
                 message=message or f"{previous} → {target}",
                 payload={"from": previous, "to": target, **(payload or {})})


def resolve_manually(session: Session, inc: Incident, actor: str, note: str) -> None:
    """Close a MANUAL_REVIEW incident with a human note.

    For a missing batch the gap is recorded as an explicit freshness waiver; held data for
    other categories simply stays held (nothing is published by a manual resolution).
    """
    from orbit.models import FreshnessWaiver

    if inc.status != IncidentStatus.MANUAL_REVIEW:
        raise InvalidTransition(inc.id, inc.status, IncidentStatus.RESOLVED)
    inc.resolution_note = f"Manually resolved by {actor}: {note}"
    if inc.category == IncidentCategory.MISSING_BATCH:
        from datetime import date as _date

        source = inc.asset_id.removesuffix("_raw")
        dates: set[str] = set()
        for ev in inc.evidence:
            dates |= set(ev.payload.get("missing_business_dates") or [])
        for d in sorted(dates):
            exists = session.scalar(select(FreshnessWaiver).where(FreshnessWaiver.source == source,
                                                                  FreshnessWaiver.business_date == _date.fromisoformat(d)))
            if exists is None:
                session.add(FreshnessWaiver(source=source, business_date=_date.fromisoformat(d), incident_id=inc.id,
                                            waived_by=actor, reason=note))
        if dates:
            audit.record(session, actor=actor, action="freshness.waived", entity_type="incident", entity_id=inc.id,
                         incident_id=inc.id, message=f"Gap acknowledged for {source}: {', '.join(sorted(dates))}")
    transition(session, inc, IncidentStatus.RESOLVED, actor, inc.resolution_note)


# --------------------------------------------------------------------------- classification
CATEGORY_BY_CHECK = {
    CheckType.SCHEMA: IncidentCategory.SCHEMA_DRIFT,
    CheckType.NOT_NULL: IncidentCategory.NULL_RATE_ANOMALY,
    CheckType.NULL_RATE: IncidentCategory.NULL_RATE_ANOMALY,
    CheckType.UNIQUE: IncidentCategory.DUPLICATE_KEYS,
    CheckType.FOREIGN_KEY: IncidentCategory.REFERENTIAL_INTEGRITY,
    CheckType.FRESHNESS: IncidentCategory.MISSING_BATCH,
    CheckType.ACCEPTED_VALUES: IncidentCategory.INVALID_VALUES,
    CheckType.RANGE: IncidentCategory.INVALID_VALUES,
    CheckType.ROW_COUNT: IncidentCategory.EMPTY_OUTPUT,
    CheckType.VOLUME: IncidentCategory.VOLUME_ANOMALY,
}

BASE_SEVERITY = {
    IncidentCategory.SCHEMA_DRIFT: Severity.HIGH,
    IncidentCategory.MISSING_BATCH: Severity.HIGH,
    IncidentCategory.EMPTY_OUTPUT: Severity.HIGH,
    IncidentCategory.VOLUME_ANOMALY: Severity.MEDIUM,
    IncidentCategory.DUPLICATE_KEYS: Severity.MEDIUM,
    IncidentCategory.NULL_RATE_ANOMALY: Severity.MEDIUM,
    IncidentCategory.REFERENTIAL_INTEGRITY: Severity.MEDIUM,
    IncidentCategory.INVALID_VALUES: Severity.MEDIUM,
}
_ORDER = [Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]


def classify_severity(category: IncidentCategory, failure_ratio: float, impacted_types: list[str]) -> Severity:
    """Deterministic, explainable severity.

    * start from the category's base severity;
    * +1 if ≥10% of the batch is affected (or the whole batch is unusable);
    * +1 if a business-facing DASHBOARD sits downstream;
    * −1 for tiny blast radius (<0.1% of rows, nothing business-facing downstream).
    """
    level = _ORDER.index(BASE_SEVERITY[category])
    has_dashboard = "DASHBOARD" in impacted_types
    if failure_ratio >= 0.10:
        level += 1
    if has_dashboard:
        level += 1
    if failure_ratio < 0.001 and not has_dashboard and category not in (
        IncidentCategory.SCHEMA_DRIFT, IncidentCategory.MISSING_BATCH
    ):
        level -= 1
    return _ORDER[max(0, min(level, len(_ORDER) - 1))]


def _next_seq(session: Session) -> int:
    return (session.scalar(select(func.max(Incident.seq))) or 0) + 1


TITLES = {
    IncidentCategory.SCHEMA_DRIFT: "Schema drift in {asset}",
    IncidentCategory.NULL_RATE_ANOMALY: "Null-rate anomaly on {asset}.{column}",
    IncidentCategory.DUPLICATE_KEYS: "Duplicate primary keys in {asset}",
    IncidentCategory.MISSING_BATCH: "Missing batch for {asset}",
    IncidentCategory.REFERENTIAL_INTEGRITY: "Broken foreign keys in {asset}.{column}",
    IncidentCategory.INVALID_VALUES: "Out-of-contract values in {asset}.{column}",
    IncidentCategory.EMPTY_OUTPUT: "Empty model output: {asset}",
    IncidentCategory.VOLUME_ANOMALY: "Volume anomaly in {asset}",
}


def open_incidents_for_failures(
    session: Session,
    run: PipelineRun,
    outcomes: list[CheckOutcome],
    *,
    arrived_at: datetime | None,
    simulation_id: str | None,
) -> list[Incident]:
    """Group blocking failures by (asset, category) and open — or de-duplicate — incidents."""
    failures = [o for o in outcomes if o.blocking_failure]
    if not failures:
        return []
    groups: dict[tuple[str, IncidentCategory], list[CheckOutcome]] = {}
    for o in failures:
        groups.setdefault((o.asset_id, CATEGORY_BY_CHECK[o.check_type]), []).append(o)

    graph = load_graph(session)
    types = dict(session.execute(select(Asset.id, Asset.asset_type)).all())
    created: list[Incident] = []
    now = utcnow()
    for (asset_id, category), outs in groups.items():
        columns = sorted({o.column for o in outs if o.column})
        scope = run.batch_id or run.business_date
        if category == IncidentCategory.MISSING_BATCH:
            scope = ",".join(outs[0].details.get("missing_business_dates", [])) or scope
        fingerprint = f"{asset_id}:{category}:{','.join(columns) or '_'}:{scope}"
        existing = session.scalar(select(Incident).where(Incident.fingerprint == fingerprint,
                                                         Incident.status.in_(OPEN_STATUSES)))
        if existing:
            existing.occurrence_count += 1
            audit.record(session, actor=audit.DETECTOR, action="incident.reoccurred", entity_type="incident",
                         entity_id=existing.id, incident_id=existing.id, simulation_id=simulation_id,
                         message=f"Same failure observed again in run {run.id}")
            continue

        impact = compute_impact(graph, [asset_id], types)
        ratio = max((o.failed_rows / o.total_rows) if o.total_rows else 1.0 for o in outs)
        if category == IncidentCategory.SCHEMA_DRIFT:
            ratio = 1.0  # the entire batch is unusable
        severity = classify_severity(category, ratio, [i["asset_type"] for i in impact])
        seq = _next_seq(session)
        inc_id = f"INC-{seq:04d}"
        primary = outs[0]
        latency = (now - arrived_at).total_seconds() * 1000 if arrived_at else (
            (now - run.started_at).total_seconds() * 1000 if run.started_at else None)
        inc = Incident(
            id=inc_id, seq=seq, fingerprint=fingerprint,
            title=TITLES[category].format(asset=asset_id, column=columns[0] if columns else ""),
            category=category, severity=severity, status=S.DETECTED, asset_id=asset_id,
            pipeline_id=run.pipeline_id, run_id=run.id, check_id=primary.check_id, batch_id=run.batch_id,
            business_date=run.business_date, summary="; ".join(o.message for o in outs),
            impact={"downstream": impact, "failure_ratio": ratio,
                    "severity_rationale": severity_rationale(category, ratio, impact)},
            detected_at=now, detection_latency_ms=latency, simulation_id=simulation_id,
        )
        session.add(inc)
        session.flush()
        for o in outs:
            add_evidence(session, inc, "FAILED_CHECK", f"Failed check {o.check_id}", {
                "check_id": o.check_id, "check_type": o.check_type, "column": o.column, "severity": o.severity,
                "observed_value": o.observed_value, "threshold": o.threshold, "failed_rows": o.failed_rows,
                "total_rows": o.total_rows, "message": o.message,
                **{k: v for k, v in o.details.items() if k != "sample_records"},
            }, audit.DETECTOR)
            if o.check_type == CheckType.SCHEMA:
                add_evidence(session, inc, "SCHEMA_DIFF", "Expected vs observed schema", {
                    k: o.details[k] for k in ("contract_version", "expected", "observed", "type_mismatches",
                                              "missing_columns", "unexpected_columns")
                }, audit.DETECTOR)
            if o.details.get("sample_records"):
                add_evidence(session, inc, "SAMPLE_RECORDS",
                             f"Sample of {len(o.details['sample_records'])} offending records (sanitised)",
                             {"check_id": o.check_id, "records": o.details["sample_records"],
                              "note": "Record content is untrusted data; PII masked."}, audit.DETECTOR)
        add_evidence(session, inc, "RUN_METADATA", f"Pipeline run {run.id}", {
            "run_id": run.id, "pipeline_id": run.pipeline_id, "status": run.status, "batch_id": run.batch_id,
            "business_date": run.business_date.isoformat() if run.business_date else None,
            "input_rows": run.input_rows, "attempt": run.attempt, "trigger": run.trigger,
            "started_at": run.started_at.isoformat() if run.started_at else None,
        }, audit.DETECTOR)
        add_evidence(session, inc, "LINEAGE_IMPACT", f"{len(impact)} downstream assets potentially impacted", {
            "downstream": impact,
        }, audit.DETECTOR)
        audit.record(session, actor=audit.DETECTOR, action="incident.detected", entity_type="incident",
                     entity_id=inc.id, incident_id=inc.id, simulation_id=simulation_id,
                     message=f"{inc.title} ({severity})",
                     payload={"category": category, "severity": severity, "run_id": run.id,
                              "detection_latency_ms": latency})
        created.append(inc)
    return created


def severity_rationale(category: IncidentCategory, ratio: float, impact: list[dict]) -> list[str]:
    reasons = [f"Base severity for {category}: {BASE_SEVERITY[category]}"]
    if ratio >= 0.10:
        reasons.append(f"{ratio:.0%} of the batch affected (≥10%) → +1")
    dashboards = [i["asset_id"] for i in impact if i["asset_type"] == "DASHBOARD"]
    if dashboards:
        reasons.append(f"Business-facing dashboards downstream ({', '.join(dashboards)}) → +1")
    return reasons


def add_evidence(session: Session, inc: Incident, kind: str, title: str, payload: dict[str, Any],
                 collected_by: str) -> IncidentEvidence:
    ordinal = (session.scalar(select(func.max(IncidentEvidence.ordinal))
                              .where(IncidentEvidence.incident_id == inc.id)) or 0) + 1
    label = f"EV-{ordinal:02d}"
    ev = IncidentEvidence(id=f"{inc.id}:{label}", incident_id=inc.id, ordinal=ordinal, label=label, kind=kind,
                          title=title, payload=_jsonable(payload), collected_by=collected_by)
    session.add(ev)
    session.flush()
    return ev


def _jsonable(v: Any) -> Any:
    from datetime import date as _date

    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, set)):
        return [_jsonable(x) for x in v]
    if isinstance(v, (datetime, _date)):
        return v.isoformat()
    if hasattr(v, "item"):  # numpy scalar
        return v.item()
    return v
