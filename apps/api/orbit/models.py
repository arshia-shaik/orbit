"""Relational model of ORBIT's operational metadata.

Design notes
------------
* All timestamps are timezone-aware UTC (``utcnow``) and stored as ISO strings by SQLite.
* Enumerations are stored as strings guarded by CHECK constraints, so the schema is
  self-describing and portable to PostgreSQL.
* JSON columns hold *structured evidence payloads* only (check details, before/after
  metrics, model output); every field the platform queries on is a real column.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from orbit.db import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class UTCDateTime(TypeDecorator):
    """Stores UTC; always returns timezone-aware datetimes (SQLite drops tzinfo)."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.astimezone(UTC).replace(tzinfo=None)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _check(column: str, enum: type[StrEnum]) -> CheckConstraint:
    values = ", ".join(f"'{v.value}'" for v in enum)
    return CheckConstraint(f"{column} IN ({values})", name=f"ck_{column}_{enum.__name__.lower()}")


# --------------------------------------------------------------------------- enums
class AssetType(StrEnum):
    SOURCE = "SOURCE"
    RAW = "RAW"
    CURATED = "CURATED"
    TRANSFORMATION = "TRANSFORMATION"
    ANALYTICS = "ANALYTICS"
    DASHBOARD = "DASHBOARD"


class PipelineKind(StrEnum):
    INGESTION = "INGESTION"
    TRANSFORMATION = "TRANSFORMATION"


class RunStatus(StrEnum):
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    SUCCESS = "SUCCESS"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


class RunTrigger(StrEnum):
    BOOTSTRAP = "BOOTSTRAP"
    SCHEDULED = "SCHEDULED"
    SIMULATION = "SIMULATION"
    REMEDIATION = "REMEDIATION"
    RETRY = "RETRY"


class CheckType(StrEnum):
    SCHEMA = "SCHEMA"
    NOT_NULL = "NOT_NULL"
    NULL_RATE = "NULL_RATE"
    UNIQUE = "UNIQUE"
    FOREIGN_KEY = "FOREIGN_KEY"
    ACCEPTED_VALUES = "ACCEPTED_VALUES"
    RANGE = "RANGE"
    FRESHNESS = "FRESHNESS"
    ROW_COUNT = "ROW_COUNT"
    VOLUME = "VOLUME"  # statistical: delivered key count vs the source's own history


class CheckSeverity(StrEnum):
    BLOCKING = "BLOCKING"
    WARN = "WARN"


class IncidentCategory(StrEnum):
    SCHEMA_DRIFT = "SCHEMA_DRIFT"
    NULL_RATE_ANOMALY = "NULL_RATE_ANOMALY"
    DUPLICATE_KEYS = "DUPLICATE_KEYS"
    MISSING_BATCH = "MISSING_BATCH"
    REFERENTIAL_INTEGRITY = "REFERENTIAL_INTEGRITY"
    INVALID_VALUES = "INVALID_VALUES"
    EMPTY_OUTPUT = "EMPTY_OUTPUT"
    VOLUME_ANOMALY = "VOLUME_ANOMALY"


class Severity(StrEnum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class IncidentStatus(StrEnum):
    DETECTED = "DETECTED"
    INVESTIGATING = "INVESTIGATING"
    REMEDIATION_PROPOSED = "REMEDIATION_PROPOSED"
    VALIDATING = "VALIDATING"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    REMEDIATING = "REMEDIATING"
    VERIFYING = "VERIFYING"
    RESOLVED = "RESOLVED"
    FAILED_REMEDIATION = "FAILED_REMEDIATION"
    MANUAL_REVIEW = "MANUAL_REVIEW"


class RemediationTemplate(StrEnum):
    QUARANTINE_INVALID = "QUARANTINE_INVALID"
    DEDUPLICATE = "DEDUPLICATE"
    SAFE_TYPE_CAST = "SAFE_TYPE_CAST"
    REPLAY_BATCH = "REPLAY_BATCH"


class PlanStatus(StrEnum):
    PROPOSED = "PROPOSED"
    VALIDATING = "VALIDATING"
    VALIDATED = "VALIDATED"
    VALIDATION_FAILED = "VALIDATION_FAILED"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    EXECUTING = "EXECUTING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    SUPERSEDED = "SUPERSEDED"


class ExecutionStatus(StrEnum):
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    ROLLED_BACK = "ROLLED_BACK"


class BatchStatus(StrEnum):
    PUBLISHED = "PUBLISHED"  # passed every blocking check; visible in the clean layer
    HELD = "HELD"  # failed a blocking check; kept in raw, never published
    REMEDIATED = "REMEDIATED"  # published after an approved remediation


class SimulationStatus(StrEnum):
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


# --------------------------------------------------------------------------- catalogue
class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (_check("asset_type", AssetType),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    asset_type: Mapped[str] = mapped_column(String(24))
    layer: Mapped[str] = mapped_column(String(24))
    description: Mapped[str] = mapped_column(Text, default="")
    owner: Mapped[str] = mapped_column(String(128), default="")
    location: Mapped[str | None] = mapped_column(String(256))
    contract_name: Mapped[str | None] = mapped_column(String(64))
    produced_by_pipeline_id: Mapped[str | None] = mapped_column(ForeignKey("pipelines.id"))
    row_count: Mapped[int | None] = mapped_column(Integer)
    last_materialized_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class LineageEdge(Base):
    __tablename__ = "lineage_edges"
    __table_args__ = (
        UniqueConstraint("upstream_id", "downstream_id", name="uq_lineage_edge"),
        CheckConstraint("upstream_id <> downstream_id", name="ck_lineage_no_self_loop"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    upstream_id: Mapped[str] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    downstream_id: Mapped[str] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    pipeline_id: Mapped[str | None] = mapped_column(ForeignKey("pipelines.id"))


class Pipeline(Base):
    __tablename__ = "pipelines"
    __table_args__ = (_check("kind", PipelineKind),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    kind: Mapped[str] = mapped_column(String(24))
    description: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(256))
    destination: Mapped[str] = mapped_column(String(256))
    schedule: Mapped[str] = mapped_column(String(64), default="daily")
    contract_name: Mapped[str | None] = mapped_column(String(64))
    sql_file: Mapped[str | None] = mapped_column(String(128))
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)

    runs: Mapped[list[PipelineRun]] = relationship(back_populates="pipeline", order_by="PipelineRun.started_at")


class PipelineRun(Base):
    __tablename__ = "pipeline_runs"
    __table_args__ = (
        _check("status", RunStatus),
        _check("trigger", RunTrigger),
        Index("ix_runs_pipeline_started", "pipeline_id", "started_at"),
        Index("ix_runs_status", "status"),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    pipeline_id: Mapped[str] = mapped_column(ForeignKey("pipelines.id"), index=True)
    status: Mapped[str] = mapped_column(String(16), default=RunStatus.PENDING)
    trigger: Mapped[str] = mapped_column(String(16))
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    retry_of_run_id: Mapped[str | None] = mapped_column(ForeignKey("pipeline_runs.id"))
    simulation_id: Mapped[str | None] = mapped_column(ForeignKey("simulation_runs.id"))
    remediation_execution_id: Mapped[str | None] = mapped_column(String(40))
    batch_id: Mapped[str | None] = mapped_column(String(96), index=True)
    business_date: Mapped[date | None] = mapped_column(Date, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    duration_ms: Mapped[float | None] = mapped_column(Float)
    input_rows: Mapped[int] = mapped_column(Integer, default=0)
    output_rows: Mapped[int] = mapped_column(Integer, default=0)
    rejected_rows: Mapped[int] = mapped_column(Integer, default=0)
    checks_passed: Mapped[int] = mapped_column(Integer, default=0)
    checks_failed: Mapped[int] = mapped_column(Integer, default=0)
    checks_warned: Mapped[int] = mapped_column(Integer, default=0)
    error_message: Mapped[str | None] = mapped_column(Text)

    pipeline: Mapped[Pipeline] = relationship(back_populates="runs")
    logs: Mapped[list[RunLog]] = relationship(order_by="RunLog.id", cascade="all, delete-orphan")


class RunLog(Base):
    __tablename__ = "run_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("pipeline_runs.id", ondelete="CASCADE"), index=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    level: Mapped[str] = mapped_column(String(8))
    event: Mapped[str] = mapped_column(String(64))
    message: Mapped[str] = mapped_column(Text)
    context: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class IngestedBatch(Base):
    """Ingestion ledger: the idempotency key for every landed batch."""

    __tablename__ = "ingested_batches"
    __table_args__ = (
        UniqueConstraint("source", "batch_id", name="uq_batch_source_id"),
        _check("status", BatchStatus),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source: Mapped[str] = mapped_column(String(64), index=True)
    batch_id: Mapped[str] = mapped_column(String(96))
    business_date: Mapped[date | None] = mapped_column(Date)
    content_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))
    row_count: Mapped[int] = mapped_column(Integer)
    published_rows: Mapped[int] = mapped_column(Integer, default=0)
    quarantined_rows: Mapped[int] = mapped_column(Integer, default=0)
    key_count: Mapped[int | None] = mapped_column(Integer)  # distinct primary keys delivered (volume history)
    run_id: Mapped[str] = mapped_column(ForeignKey("pipeline_runs.id"))
    arrived_at: Mapped[datetime] = mapped_column(UTCDateTime())
    processed_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


# --------------------------------------------------------------------------- quality
class QualityCheck(Base):
    __tablename__ = "quality_checks"
    __table_args__ = (_check("check_type", CheckType), _check("severity", CheckSeverity))

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"), index=True)
    check_type: Mapped[str] = mapped_column(String(24))
    column_name: Mapped[str | None] = mapped_column(String(64))
    severity: Mapped[str] = mapped_column(String(16))
    description: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class QualityResult(Base):
    __tablename__ = "quality_results"
    __table_args__ = (Index("ix_results_asset_executed", "asset_id", "executed_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    check_id: Mapped[str] = mapped_column(ForeignKey("quality_checks.id"), index=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("pipeline_runs.id", ondelete="CASCADE"), index=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"))
    passed: Mapped[bool] = mapped_column(Boolean)
    severity: Mapped[str] = mapped_column(String(16))
    observed_value: Mapped[float | None] = mapped_column(Float)
    threshold: Mapped[float | None] = mapped_column(Float)
    failed_rows: Mapped[int] = mapped_column(Integer, default=0)
    total_rows: Mapped[int] = mapped_column(Integer, default=0)
    message: Mapped[str] = mapped_column(Text, default="")
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    duration_ms: Mapped[float] = mapped_column(Float, default=0)
    executed_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)

    check: Mapped[QualityCheck] = relationship()


# --------------------------------------------------------------------------- incidents
class Incident(Base):
    __tablename__ = "incidents"
    __table_args__ = (
        _check("status", IncidentStatus),
        _check("severity", Severity),
        _check("category", IncidentCategory),
        Index("ix_incidents_status", "status"),
        Index("ix_incidents_fingerprint", "fingerprint"),
    )

    id: Mapped[str] = mapped_column(String(16), primary_key=True)  # INC-0001
    seq: Mapped[int] = mapped_column(Integer, unique=True)
    fingerprint: Mapped[str] = mapped_column(String(160))
    title: Mapped[str] = mapped_column(String(256))
    category: Mapped[str] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(24), default=IncidentStatus.DETECTED)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"), index=True)
    pipeline_id: Mapped[str] = mapped_column(ForeignKey("pipelines.id"))
    run_id: Mapped[str] = mapped_column(ForeignKey("pipeline_runs.id"))
    check_id: Mapped[str | None] = mapped_column(ForeignKey("quality_checks.id"))
    batch_id: Mapped[str | None] = mapped_column(String(96))
    business_date: Mapped[date | None] = mapped_column(Date)
    summary: Mapped[str] = mapped_column(Text)
    impact: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    occurrence_count: Mapped[int] = mapped_column(Integer, default=1)
    detected_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    detection_latency_ms: Mapped[float | None] = mapped_column(Float)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    resolution_note: Mapped[str | None] = mapped_column(Text)
    simulation_id: Mapped[str | None] = mapped_column(ForeignKey("simulation_runs.id"))

    evidence: Mapped[list[IncidentEvidence]] = relationship(
        order_by="IncidentEvidence.ordinal", cascade="all, delete-orphan"
    )


class IncidentEvidence(Base):
    __tablename__ = "incident_evidence"
    __table_args__ = (UniqueConstraint("incident_id", "ordinal", name="uq_evidence_ordinal"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True)  # INC-0001:EV-03
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(16))  # EV-03 (the ID shown to humans and the LLM)
    kind: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(256))
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    collected_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    collected_by: Mapped[str] = mapped_column(String(64))


class Investigation(Base):
    __tablename__ = "investigations"

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    engine: Mapped[str] = mapped_column(String(32))  # "rules" | "llm"
    model: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))  # COMPLETED | FAILED
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    rules_result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    fallback_reason: Mapped[str | None] = mapped_column(Text)
    grounding: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    latency_ms: Mapped[float] = mapped_column(Float, default=0)
    initiated_by: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


# --------------------------------------------------------------------------- AI gateway
class AIDecision(Base):
    """One row per request the AI gateway evaluated, whether or not a model was called."""

    __tablename__ = "ai_decisions"
    __table_args__ = (Index("ix_ai_decisions_created", "created_at"),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    purpose: Mapped[str] = mapped_column(String(48))  # e.g. incident_diagnosis
    incident_id: Mapped[str | None] = mapped_column(String(16), index=True)
    investigation_id: Mapped[str | None] = mapped_column(String(40))
    actor: Mapped[str] = mapped_column(String(64))
    # CALLED | CACHE_HIT | SKIPPED | DENIED | FAILED
    outcome: Mapped[str] = mapped_column(String(16), index=True)
    engine: Mapped[str] = mapped_column(String(16))  # what produced the final answer: llm | rules
    model_id: Mapped[str | None] = mapped_column(String(48))  # registry id
    model_name: Mapped[str | None] = mapped_column(String(64))
    location: Mapped[str | None] = mapped_column(String(16))
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    redactions: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)
    injection: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0)
    reference_cost_usd: Mapped[float] = mapped_column(Float, default=0)
    fingerprint: Mapped[str | None] = mapped_column(String(64), index=True)
    policy_version: Mapped[int] = mapped_column(Integer)
    policy_sha256: Mapped[str] = mapped_column(String(64))
    latency_ms: Mapped[float] = mapped_column(Float, default=0)


class AIResponseCache(Base):
    """Validated model responses keyed by request fingerprint: identical request, identical answer."""

    __tablename__ = "ai_response_cache"

    fingerprint: Mapped[str] = mapped_column(String(64), primary_key=True)
    model_name: Mapped[str] = mapped_column(String(64))
    response: Mapped[str] = mapped_column(Text)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    hits: Mapped[int] = mapped_column(Integer, default=0)


# --------------------------------------------------------------------------- remediation
class RemediationPlan(Base):
    __tablename__ = "remediation_plans"
    __table_args__ = (_check("status", PlanStatus), _check("template", RemediationTemplate))

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    investigation_id: Mapped[str | None] = mapped_column(ForeignKey("investigations.id"))
    template: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(24), default=PlanStatus.PROPOSED)
    title: Mapped[str] = mapped_column(String(256))
    rationale: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    validation: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    input_hash: Mapped[str | None] = mapped_column(String(64))  # content hash validated against
    proposed_by: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    validated_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    decided_by: Mapped[str | None] = mapped_column(String(64))
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    decision_comment: Mapped[str | None] = mapped_column(Text)


class RemediationExecution(Base):
    __tablename__ = "remediation_executions"
    __table_args__ = (_check("status", ExecutionStatus),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    # one execution per plan: the database itself enforces idempotency
    plan_id: Mapped[str] = mapped_column(ForeignKey("remediation_plans.id"), unique=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True)
    status: Mapped[str] = mapped_column(String(16))
    initiated_by: Mapped[str] = mapped_column(String(64))
    started_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    verification: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error_message: Mapped[str | None] = mapped_column(Text)


# --------------------------------------------------------------------------- audit & simulation
class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (Index("ix_audit_incident", "incident_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    actor: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(64))
    entity_type: Mapped[str] = mapped_column(String(32))
    entity_id: Mapped[str] = mapped_column(String(64))
    incident_id: Mapped[str | None] = mapped_column(String(16))
    simulation_id: Mapped[str | None] = mapped_column(String(40), index=True)
    message: Mapped[str] = mapped_column(Text, default="")
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class SimulationRun(Base):
    __tablename__ = "simulation_runs"
    __table_args__ = (_check("status", SimulationStatus),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    scenario: Mapped[str] = mapped_column(String(32))
    intensity: Mapped[str] = mapped_column(String(16))
    seed: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default=SimulationStatus.PENDING)
    business_date: Mapped[date | None] = mapped_column(Date)
    initiated_by: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    injection: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error_message: Mapped[str | None] = mapped_column(Text)


class FreshnessWaiver(Base):
    """A human-acknowledged gap: a business date that will never arrive (e.g. lost upstream).

    Created only by manually resolving a MISSING_BATCH incident, so freshness monitoring stops
    re-alerting on a gap someone has already accepted — with an audit trail of who and why.
    """

    __tablename__ = "freshness_waivers"
    __table_args__ = (UniqueConstraint("source", "business_date", name="uq_waiver_source_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source: Mapped[str] = mapped_column(String(64), index=True)
    business_date: Mapped[date] = mapped_column(Date)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id"))
    waived_by: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class WorkspaceState(Base):
    """Single-row state of the sandbox workspace (logical business clock)."""

    __tablename__ = "workspace_state"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    business_date: Mapped[date] = mapped_column(Date)
    baseline_fingerprint: Mapped[str] = mapped_column(String(64))
    last_reset_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_sync_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
