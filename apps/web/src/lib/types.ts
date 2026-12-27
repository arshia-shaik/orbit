// Mirrors apps/api/orbit/api/schemas.py — the backend is the source of truth.

export type HealthStatus = "FAILED" | "POTENTIALLY_IMPACTED" | "HEALTHY" | "UNKNOWN";
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type RunStatus = "PENDING" | "RUNNING" | "SUCCESS" | "FAILED" | "SKIPPED";
export type IncidentStatus =
  | "DETECTED" | "INVESTIGATING" | "REMEDIATION_PROPOSED" | "VALIDATING" | "AWAITING_APPROVAL"
  | "REMEDIATING" | "VERIFYING" | "RESOLVED" | "FAILED_REMEDIATION" | "MANUAL_REVIEW";
export type AssetType = "SOURCE" | "RAW" | "CURATED" | "TRANSFORMATION" | "ANALYTICS" | "DASHBOARD";

export interface Page<T> { items: T[]; total: number; page: number; page_size: number }

export interface AssetHealth {
  status: HealthStatus;
  incident_ids: string[];
  via?: string | null;
  distance?: number | null;
  path?: string[] | null;
}

export interface Asset {
  id: string;
  name: string;
  asset_type: AssetType;
  layer: string;
  description: string;
  owner: string;
  location: string | null;
  contract_name: string | null;
  produced_by_pipeline_id: string | null;
  row_count: number | null;
  last_materialized_at: string | null;
  health: AssetHealth | null;
  quality_pass_rate: number | null;
}

export interface LineageNode extends Asset {
  upstream_count: number;
  downstream_count: number;
  open_incidents: number;
}

export interface LineageGraph {
  nodes: LineageNode[];
  edges: { id: number; source: string; target: string; pipeline_id: string | null }[];
  summary: Partial<Record<HealthStatus, number>>;
}

export interface ImpactEntry { asset_id: string; asset_type: string; distance: number; path: string[]; via?: string }

export interface Traversal { asset_id: string; upstream: ImpactEntry[]; downstream: ImpactEntry[]; traversal_ms: number }

export interface Run {
  id: string;
  pipeline_id: string;
  status: RunStatus;
  trigger: string;
  attempt: number;
  retry_of_run_id: string | null;
  simulation_id: string | null;
  remediation_execution_id: string | null;
  batch_id: string | null;
  business_date: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  input_rows: number;
  output_rows: number;
  rejected_rows: number;
  checks_passed: number;
  checks_failed: number;
  checks_warned: number;
  error_message: string | null;
}

export interface RunLog { id: number; ts: string; level: string; event: string; message: string; context: Record<string, unknown> }

export interface QualityResult {
  id: number;
  check_id: string;
  run_id: string;
  asset_id: string;
  passed: boolean;
  severity: string;
  observed_value: number | null;
  threshold: number | null;
  failed_rows: number;
  total_rows: number;
  message: string;
  details: Record<string, unknown>;
  duration_ms: number;
  executed_at: string;
  check_type?: string | null;
  column_name?: string | null;
}

export interface Pipeline {
  id: string;
  name: string;
  kind: "INGESTION" | "TRANSFORMATION";
  description: string;
  source: string;
  destination: string;
  schedule: string;
  contract_name: string | null;
  sql_file: string | null;
  last_run: Run | null;
  status: string;
  success_rate: number | null;
  avg_duration_ms: number | null;
  total_runs: number;
  records_processed: number;
  recent_statuses: string[];
}

export interface RunDetail {
  run: Run;
  pipeline: Pipeline;
  logs: RunLog[];
  quality_results: QualityResult[];
  incident_ids: string[];
  retries: Run[];
}

export interface Incident {
  id: string;
  title: string;
  category: string;
  severity: Severity;
  status: IncidentStatus;
  asset_id: string;
  pipeline_id: string;
  run_id: string;
  check_id: string | null;
  batch_id: string | null;
  business_date: string | null;
  summary: string;
  occurrence_count: number;
  detected_at: string;
  detection_latency_ms: number | null;
  resolved_at: string | null;
  resolution_note: string | null;
  simulation_id: string | null;
  impacted_count: number;
}

export interface Evidence {
  id: string;
  label: string;
  kind: string;
  title: string;
  payload: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  collected_at: string;
  collected_by: string;
}

export interface Diagnosis {
  summary: string;
  category: string;
  root_cause: string;
  supporting_evidence: string[];
  impacted_assets: string[];
  suggested_remediation: string;
  risks: string[];
  confidence: "low" | "medium" | "high";
  confidence_rationale: string;
  evidence_sufficient: boolean;
  additional_information_needed: string[];
}

export interface Investigation {
  id: string;
  engine: "rules" | "llm";
  model: string | null;
  status: string;
  result: Diagnosis;
  rules_result: Diagnosis;
  fallback_reason: string | null;
  grounding: { valid: boolean; cited_evidence: string[]; unknown_evidence_ids: string[]; unknown_assets: string[]; category_matches_detector: boolean; note?: string };
  latency_ms: number;
  initiated_by: string;
  created_at: string;
}

export interface Execution {
  id: string;
  plan_id: string;
  idempotency_key: string;
  status: "RUNNING" | "SUCCEEDED" | "FAILED" | "ROLLED_BACK";
  initiated_by: string;
  started_at: string;
  finished_at: string | null;
  steps: { step: string; detail: string; at: string }[];
  verification: { passed?: boolean; failures?: string[]; downstream_runs?: { id: string; pipeline_id: string; status: string }[] };
  error_message: string | null;
}

export interface CheckSummary {
  checks_run: number;
  blocking_failures: string[];
  warnings?: string[];
  rows?: number;
  results?: { check_id: string; passed: boolean; severity: string; message: string; failed_rows: number }[];
}

export interface Plan {
  id: string;
  incident_id: string;
  investigation_id: string | null;
  template: "QUARANTINE_INVALID" | "DEDUPLICATE" | "SAFE_TYPE_CAST" | "REPLAY_BATCH";
  status: string;
  title: string;
  rationale: string;
  params: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  validation: {
    passed?: boolean;
    error?: string;
    before?: CheckSummary;
    after?: CheckSummary;
    accounting?: Record<string, number | boolean>;
    quarantine_preview?: Record<string, unknown>[];
    isolated_path?: string;
    raw_sha256?: string;
    candidate_sha256?: string;
  };
  proposed_by: string;
  created_at: string;
  validated_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_comment: string | null;
  execution: Execution | null;
}

export interface AuditEvent {
  id: number;
  ts: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  incident_id: string | null;
  simulation_id: string | null;
  message: string;
  payload: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface IncidentDetail {
  incident: Incident;
  impact: { downstream?: ImpactEntry[]; failure_ratio?: number; severity_rationale?: string[] };
  evidence: Evidence[];
  investigations: Investigation[];
  plans: Plan[];
  timeline: AuditEvent[];
  run: Run | null;
  quality_results: QualityResult[];
  allowed_actions: string[];
}

export interface TimelinePoint {
  business_date: string;
  runs_success: number;
  runs_failed: number;
  records_ingested: number;
  quality_pass_rate: number | null;
  checks_executed: number;
  avg_run_ms: number | null;
  incidents_low: number;
  incidents_medium: number;
  incidents_high: number;
  incidents_critical: number;
}

export interface Overview {
  range: string;
  since: string | null;
  business_date: string | null;
  last_sync_at: string | null;
  kpis: {
    monitored_assets: number;
    healthy_pipelines: number;
    total_pipelines: number;
    active_incidents: number;
    active_by_severity: Record<Severity, number>;
    quality_pass_rate: number | null;
    checks_executed: number;
    avg_detection_latency_ms: number | null;
    detection_samples: number;
    failed_runs: number;
    total_runs: number;
    records_ingested: number;
  };
  timeline: TimelinePoint[];
  incidents_by_severity: { severity: Severity; count: number }[];
  incidents_by_category: { category: string; count: number }[];
  pipeline_durations: { pipeline_id: string; kind: string; avg_ms: number; p95_ms: number; runs: number }[];
  asset_health: { status: HealthStatus; count: number }[];
  recent_incidents: Incident[];
  available_ranges: string[];
}

export interface Health {
  status: string;
  version: string;
  database: string;
  baseline: string;
  llm: { available: boolean; model: string; detail: string };
  read_only: boolean;
  workspace: { business_date: string | null; last_sync_at: string | null; initialised: boolean };
  busy: boolean;
}

export interface Scenario {
  key: string;
  title: string;
  description: string;
  target: string;
  expected_category: string | null;
  intensity_help: Record<string, string>;
}

export interface Simulation {
  id: string;
  scenario: string;
  intensity: string;
  seed: number;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  business_date: string | null;
  initiated_by: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  injection: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  result: { runs?: { id: string; pipeline_id: string; status: string }[]; incident_ids?: string[]; failed_runs?: number; detected?: boolean | null };
  error_message: string | null;
}

export interface SimulationDetail { simulation: Simulation; events: AuditEvent[]; incidents: Incident[] }

export interface AssetDetail {
  asset: Asset;
  upstream: { asset_id: string; distance: number; asset_type: string }[];
  downstream: { asset_id: string; distance: number; asset_type: string }[];
  checks: {
    id: string; check_type: string; column_name: string | null; severity: string; description: string;
    latest: QualityResult | null; history: boolean[];
  }[];
  recent_runs: Run[];
  incidents: Incident[];
  schema: {
    contract: string; version: number; owner: string; primary_key: string; cadence: string;
    columns: { name: string; type: string; nullable: boolean; max_null_rate?: number | null; accepted_values?: string[] | null; min?: number | null }[];
    foreign_keys: { column: string; references: string; severity: string }[];
  } | null;
  preview: { source_file: string; columns: string[]; rows: Record<string, unknown>[] } | null;
}

export interface RuntimeSettings {
  environment: string;
  read_only: boolean;
  profile: { seed: number; customers: number; products: number; orders: number; history_days: number; start_date: string; fingerprint: string };
  llm: { enabled: boolean; url: string; model: string };
  contracts: { name: string; version: number; owner: string; cadence: string; columns: number; primary_key: string }[];
  max_run_retries: number;
}

// ------------------------------------------------------------------ AI governance
export type AIOutcome = "CALLED" | "CACHE_HIT" | "SKIPPED" | "DENIED" | "FAILED";
export type StepVerdict = "pass" | "warn" | "skip" | "deny" | "info" | "fail";

export interface AIStep {
  step: string;
  verdict: StepVerdict;
  detail: string;
  counts?: Record<string, number>;
  candidates?: string[];
  blocked?: string[];
  used_today?: number;
}

export interface AIDecision {
  id: string;
  created_at: string;
  purpose: string;
  incident_id: string | null;
  investigation_id: string | null;
  actor: string;
  outcome: AIOutcome;
  engine: "llm" | "rules";
  model_id: string | null;
  model_name: string | null;
  location: string | null;
  steps: AIStep[];
  redactions: Record<string, number>;
  injection: Record<string, number>;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  reference_cost_usd: number;
  fingerprint: string | null;
  policy_version: number;
  policy_sha256: string;
  latency_ms: number;
}

export interface AIModelSpec {
  id: string;
  provider: string;
  model: string;
  location: "local" | "remote";
  tier: string;
  context_tokens: number;
  usd_per_1k_input: number;
  usd_per_1k_output: number;
  allowed: boolean;
  verdict: string;
}

export interface AIPolicy {
  name: string;
  version: number;
  sha256: string;
  path: string;
  need: { skip_when_rules_confidence: string[] };
  redaction: { detectors: string[]; deny_on: string[] };
  injection: { on_detect: string };
  injection_patterns: string[];
  residency: { allowed_locations: string[] };
  budget: { max_input_tokens_per_call: number; max_output_tokens_per_call: number; daily_token_budget: number };
  reproducibility: { temperature: number; seed: number; cache_responses: boolean };
  routing: { min_tier_by_severity: Record<string, string>; tiers: string[]; reference_model: string | null };
  models: AIModelSpec[];
  llm_enabled: boolean;
}

export interface AISummary {
  decisions: number;
  by_outcome: Record<AIOutcome, number>;
  model_calls: number;
  calls_avoided: number;
  values_redacted: number;
  injection_flags: number;
  spend_usd: number;
  reference_spend_usd: number;
  tokens_governed: number;
  tokens_today: number;
  daily_token_budget: number;
  decisions_today: number;
  cached_responses: number;
  policy_version: number;
  policy_sha256: string;
}

export interface DryRun {
  dry_run: true;
  outcome: AIOutcome;
  would_use_model: boolean;
  decision: AIDecision;
}
