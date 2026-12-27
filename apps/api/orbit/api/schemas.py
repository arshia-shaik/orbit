"""Pydantic request/response models (the public API contract, surfaced in OpenAPI)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field

T = TypeVar("T")


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] | None = None


class ErrorResponse(BaseModel):
    error: ErrorBody


# --------------------------------------------------------------------------- catalogue
class AssetHealth(BaseModel):
    status: Literal["FAILED", "POTENTIALLY_IMPACTED", "HEALTHY", "UNKNOWN"]
    incident_ids: list[str] = []
    via: str | None = None
    distance: int | None = None
    path: list[str] | None = None


class AssetOut(ORM):
    id: str
    name: str
    asset_type: str
    layer: str
    description: str
    owner: str
    location: str | None
    contract_name: str | None
    produced_by_pipeline_id: str | None
    row_count: int | None
    last_materialized_at: datetime | None
    health: AssetHealth | None = None
    quality_pass_rate: float | None = None


class LineageNode(AssetOut):
    upstream_count: int
    downstream_count: int
    open_incidents: int


class LineageEdgeOut(BaseModel):
    id: int
    source: str
    target: str
    pipeline_id: str | None


class LineageGraph(BaseModel):
    nodes: list[LineageNode]
    edges: list[LineageEdgeOut]
    summary: dict[str, int]


class TraversalOut(BaseModel):
    asset_id: str
    upstream: list[dict[str, Any]]
    downstream: list[dict[str, Any]]
    traversal_ms: float


class RunOut(ORM):
    id: str
    pipeline_id: str
    status: str
    trigger: str
    attempt: int
    retry_of_run_id: str | None
    simulation_id: str | None
    remediation_execution_id: str | None
    batch_id: str | None
    business_date: date | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: float | None
    input_rows: int
    output_rows: int
    rejected_rows: int
    checks_passed: int
    checks_failed: int
    checks_warned: int
    error_message: str | None


class RunLogOut(ORM):
    id: int
    ts: datetime
    level: str
    event: str
    message: str
    context: dict[str, Any]


class QualityResultOut(ORM):
    id: int
    check_id: str
    run_id: str
    asset_id: str
    passed: bool
    severity: str
    observed_value: float | None
    threshold: float | None
    failed_rows: int
    total_rows: int
    message: str
    details: dict[str, Any]
    duration_ms: float
    executed_at: datetime
    check_type: str | None = None
    column_name: str | None = None


class CheckOut(ORM):
    id: str
    asset_id: str
    check_type: str
    column_name: str | None
    severity: str
    description: str
    params: dict[str, Any]


class PipelineOut(ORM):
    id: str
    name: str
    kind: str
    description: str
    source: str
    destination: str
    schedule: str
    contract_name: str | None
    sql_file: str | None
    last_run: RunOut | None = None
    status: str = "UNKNOWN"
    success_rate: float | None = None
    avg_duration_ms: float | None = None
    total_runs: int = 0
    records_processed: int = 0
    recent_statuses: list[str] = []


class RunDetail(BaseModel):
    run: RunOut
    pipeline: PipelineOut
    logs: list[RunLogOut]
    quality_results: list[QualityResultOut]
    incident_ids: list[str]
    retries: list[RunOut]


# --------------------------------------------------------------------------- incidents
class IncidentOut(ORM):
    id: str
    title: str
    category: str
    severity: str
    status: str
    asset_id: str
    pipeline_id: str
    run_id: str
    check_id: str | None
    batch_id: str | None
    business_date: date | None
    summary: str
    occurrence_count: int
    detected_at: datetime
    detection_latency_ms: float | None
    resolved_at: datetime | None
    resolution_note: str | None
    simulation_id: str | None
    impacted_count: int = 0


class EvidenceOut(ORM):
    id: str
    label: str
    kind: str
    title: str
    payload: dict[str, Any]
    collected_at: datetime
    collected_by: str


class InvestigationOut(ORM):
    id: str
    engine: str
    model: str | None
    status: str
    result: dict[str, Any]
    rules_result: dict[str, Any]
    fallback_reason: str | None
    grounding: dict[str, Any]
    latency_ms: float
    initiated_by: str
    created_at: datetime


class AIDecisionOut(ORM):
    id: str
    created_at: datetime
    purpose: str
    incident_id: str | None
    investigation_id: str | None
    actor: str
    outcome: str
    engine: str
    model_id: str | None
    model_name: str | None
    location: str | None
    steps: list[dict[str, Any]]
    redactions: dict[str, int]
    injection: dict[str, int]
    input_tokens: int
    output_tokens: int
    cost_usd: float
    reference_cost_usd: float
    fingerprint: str | None
    policy_version: int
    policy_sha256: str
    latency_ms: float


class DryRunRequest(BaseModel):
    incident_id: str = Field(pattern=r"^INC-\d{4,}$")


class DryRunOut(BaseModel):
    dry_run: Literal[True] = True
    outcome: str
    would_use_model: bool
    decision: AIDecisionOut


class ExecutionOut(ORM):
    id: str
    plan_id: str
    idempotency_key: str
    status: str
    initiated_by: str
    started_at: datetime
    finished_at: datetime | None
    steps: list[dict[str, Any]]
    verification: dict[str, Any]
    error_message: str | None


class PlanOut(ORM):
    id: str
    incident_id: str
    investigation_id: str | None
    template: str
    status: str
    title: str
    rationale: str
    params: dict[str, Any]
    validation: dict[str, Any]
    proposed_by: str
    created_at: datetime
    validated_at: datetime | None
    decided_by: str | None
    decided_at: datetime | None
    decision_comment: str | None
    execution: ExecutionOut | None = None


class AuditOut(ORM):
    id: int
    ts: datetime
    actor: str
    action: str
    entity_type: str
    entity_id: str
    incident_id: str | None
    simulation_id: str | None
    message: str
    payload: dict[str, Any]


class IncidentDetail(BaseModel):
    incident: IncidentOut
    impact: dict[str, Any]
    evidence: list[EvidenceOut]
    investigations: list[InvestigationOut]
    plans: list[PlanOut]
    timeline: list[AuditOut]
    run: RunOut | None
    quality_results: list[QualityResultOut]
    allowed_actions: list[str]


class InvestigateRequest(BaseModel):
    use_llm: bool | None = Field(default=None, description="Override ORBIT_OLLAMA_ENABLED for this request")


class InvestigateResponse(BaseModel):
    investigation: InvestigationOut
    plan: PlanOut | None
    incident_status: str


class ApproveRequest(BaseModel):
    comment: str | None = Field(default=None, max_length=500)


class RejectRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class ResolveRequest(BaseModel):
    note: str = Field(min_length=5, max_length=1000)


class ExecuteResponse(BaseModel):
    execution: ExecutionOut
    replayed: bool = Field(description="True when this request returned an existing execution (idempotent repeat)")
    incident_status: str


# --------------------------------------------------------------------------- simulations
class ScenarioOut(BaseModel):
    key: str
    title: str
    description: str
    target: str
    expected_category: str | None
    intensity_help: dict[str, str]


class SimulationRequest(BaseModel):
    scenario: str = Field(pattern=r"^[a-z_]{3,40}$")
    intensity: Literal["low", "medium", "high"] = "medium"
    seed: int | None = Field(default=None, ge=0, le=2**31 - 1)


class SimulationOut(ORM):
    id: str
    scenario: str
    intensity: str
    seed: int
    status: str
    business_date: date | None
    initiated_by: str
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    injection: dict[str, Any]
    result: dict[str, Any]
    error_message: str | None


class SimulationDetail(BaseModel):
    simulation: SimulationOut
    events: list[AuditOut]
    incidents: list[IncidentOut]
