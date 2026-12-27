# Architecture

This document explains how ORBIT is put together and why. For individual trade-offs, see
[engineering-decisions.md](engineering-decisions.md).

## 1. System overview

```mermaid
flowchart TB
  subgraph Browser
    UI[Next.js console<br/>TanStack Query · React Flow · Recharts]
  end
  subgraph API["FastAPI process"]
    R[REST routes<br/>Pydantic models · error envelope] --> S
    SSE[/api/events<br/>SSE over audit log/]
    subgraph S[Services]
      ORC[orchestrator] --> ING[pipelines: ingestion]
      ORC --> TRN[pipelines: transforms]
      ING --> Q[quality engine]
      ING --> DET[incident detector]
      DET --> LIN[lineage]
      INV[investigator] --> LLM[Ollama client]
      INV --> REC[recommender]
      REM[remediation engine]
      SIM[chaos simulator] --> ORC
    end
  end
  subgraph Storage
    DB[(Operational DB<br/>SQLite WAL / Postgres)]
    FS[(Sandbox workspace<br/>Parquet files)]
    BL[(Baseline<br/>hash-verified, read-only)]
  end
  UI -- REST --> R
  UI -- EventSource --> SSE
  S --> DB
  S --> FS
  BL -. reset .-> FS
  LLM -. optional, local .-> OL[(Ollama)]
```

A single Python process hosts both the **control plane** (API, state machine, audit log) and the
**data plane** (DuckDB over Parquet). For a laptop-scale prototype that's deliberate. The service
boundaries are module boundaries, so each one could later become a worker behind a queue.

## 2. Data plane

### 2.1 Datasets and topology

| Source | Cadence | Rows (default profile) | Contract highlights |
|---|---|---|---|
| customers | snapshot | 2,000 | PK, `region` null rate ≤ 5%, segment ∈ set |
| products | snapshot | 200 | PK, `price ≥ 0` |
| inventory | snapshot | 200 | FK → products |
| orders | daily | 10,000 over 14 days | PK, 7 required columns, status ∈ set, FK → customers and products, freshness |
| payments | daily | 10,000 over 14 days | PK, `amount ≥ 0`, FK → orders (**warn**, because facts can arrive late) |

The lineage has 23 assets: 5 sources → 5 raw → 5 clean → 4 transformations → 2 analytics models + 2 dashboards.

```
customers_source → customers_raw → customers_clean ─┐
orders_source    → orders_raw    → orders_clean ────┼─► build_customer_analytics → customer_analytics
                                        │           └─► build_revenue_mart ──────► revenue_mart ─► build_executive_dashboard ─► executive_dashboard
payments_source  → payments_raw  → payments_clean ──────┘        ▲
products_source  → products_raw  → products_clean ───────────────┴─► build_inventory_dashboard ─► inventory_dashboard
inventory_source → inventory_raw → inventory_clean ──────────────────┘
```

### 2.2 Deterministic generation

`services/generator.py` builds every table as a pure function of `(seed, profile)`, and each daily
batch as a pure function of `(seed, day_index)`, using NumPy `default_rng([seed, stream, day])`.
Faker only seeds small name pools. Row generation is vectorised, so 1M orders take seconds.
Order IDs are contiguous across days, so "day 15" in a simulation is always the same 714 rows.

The **baseline** (`data/baseline/`) is written once along with a `manifest.json` of SHA-256 hashes.
Reset re-verifies every hash before rebuilding the sandbox, so the canonical data cannot be modified
without detection.

### 2.3 Workspace layout (sandbox)

```
landing/<source>/<batch>.parquet     what upstream delivered (mtime = arrival time)
archive/<source>/<batch>.parquet     upstream's own retained copy (enables replay)
raw/<source>/<batch>.parquet         immutable copy of every processed batch
clean/<source>/<batch>.parquet       published partitions (one file per batch → idempotent re-publish)
quarantine/<source>/<batch>.parquet  rows removed by an approved remediation, with _quarantine_reason
curated/<model>.parquet              DuckDB model outputs
remediation/<plan_id>/               isolated input, candidate, quarantine, backup
```

Every write is atomic: write to `*.tmp`, then `os.replace`.

### 2.4 Write-audit-publish ingestion

```mermaid
sequenceDiagram
  participant O as Orchestrator
  participant L as Ledger (ingested_batches)
  participant FS as Workspace
  participant Q as Quality engine (DuckDB)
  participant D as Detector
  O->>FS: list landing/<source>
  O->>L: skip (source, batch_id) whose sha256 is unchanged (idempotency)
  O->>FS: copy landing → raw (atomic)
  O->>Q: register batch + clean views (excluding this batch)
  Q-->>O: CheckOutcome[] (schema, unique, not-null, null-rate, accepted, range, FK)
  alt any BLOCKING failure
    O->>L: status = HELD
    O->>D: open incidents (grouped by asset × category, fingerprinted)
  else
    O->>FS: publish clean/<source>/<batch>.parquet
    O->>L: status = PUBLISHED
  end
  O->>Q: freshness: every business date up to as_of arrived (or is waived)
```

* **Run states:** `PENDING → RUNNING → SUCCESS | FAILED`. A failed quality gate means a **failed run**.
* **Retries:** an unexpected exception marks the run FAILED and starts a *new* run (`attempt+1`, `trigger=RETRY`, `retry_of_run_id`). Quality failures are deterministic and are never retried.
* **Drifted columns:** when a column's type has drifted, value checks on it are skipped (they would be meaningless); the schema check reports the drift.
* **Rows failing checks:** a held batch records how many rows violate any row predicate, so the operator sees the blast radius, not just "failed".

### 2.5 Quality engine

Checks are **generated from contracts** (`define_checks`) and executed as SQL over an Arrow batch
registered in DuckDB. Row-level checks are expressed as SQL predicates (`invalid_row_predicate`).
The **same predicates** drive quarantine, so "what failed" and "what gets removed" cannot diverge.

Uniqueness is the subtle one. It distinguishes:
* duplicate keys within the batch (surplus rows);
* keys whose copies have **conflicting payloads**, which can never be auto-resolved;
* keys already published in earlier partitions, and how many of those are **exact replays**.

Every outcome carries the observed value, threshold, failing-row count and a sanitised sample of
offending records. That becomes incident evidence.

**Volume** is the one statistical check, enabled per contract with a `volume:` block (orders and
payments). It catches what row-level checks can't: a partial export where every delivered row is valid.
* The measure is **new distinct primary keys** (`pipelines.key_count`). Duplicates inside the batch and keys already
  published are excluded, since the uniqueness check already reports them. Counting them twice would turn one fault into two incidents.
* The baseline is the source's own history: `key_count` of the last `window` (14) **published or remediated** batches
  from `ingested_batches`. Held batches never pollute it, and nothing is evaluated until `min_history` (5) exist.
* σ̂ = 1.4826·MAD, falling back to 1.2533·mean absolute deviation when MAD is 0 and floored at one key; z = (x − median) / σ̂.
* The batch fails only if |z| > 3.5 (Iglewicz–Hoaglin) **and** |Δ| / median ≥ 20%. The synthetic sources deliver an almost
  constant 714 orders a day (MAD = 0), so without the practical floor a one-row wobble would page someone.
* The evidence stores the median, MAD, z, expected range and the full history window, and the workbench charts them.
  A partial export is replayed from the upstream archive only if the archived version is itself back in range;
  the replay is re-validated, volume check included.

### 2.6 Transformations

Four SQL files in `pipelines/transformations/` run in DuckDB over `<source>_clean` views. Each
output is written atomically to `curated/` and gets a blocking row-count check. When ingestion
holds a batch, the models still rebuild **from the last published data**. They are therefore
*potentially impacted* (missing a day), not corrupted.

## 3. Control plane

### 3.1 Operational schema (Alembic-managed)

| Table | Purpose |
|---|---|
| `assets`, `lineage_edges`, `pipelines`, `quality_checks` | catalogue (seeded from contracts + transform registry) |
| `pipeline_runs`, `run_logs` | every execution, with structured logs |
| `ingested_batches` | idempotency ledger (source, batch_id, sha256, PUBLISHED/HELD/REMEDIATED) |
| `quality_results` | one row per check per run |
| `incidents`, `incident_evidence` | incidents plus labelled evidence (`EV-01`…) |
| `investigations` | diagnosis, engine, model, grounding report, fallback reason |
| `remediation_plans`, `remediation_executions` | plan lifecycle; one execution per plan (unique) |
| `audit_events` | append-only trail; the SSE stream reads from it |
| `simulation_runs`, `workspace_state`, `freshness_waivers` | chaos runs, logical clock, acknowledged gaps |

Enumerations are strings guarded by `CHECK` constraints. Timestamps are UTC, and a
`UTCDateTime` type decorator restores tz-awareness lost by SQLite. JSON columns hold only
structured evidence payloads; everything the platform queries on is a real column.

### 3.2 Incident lifecycle

```mermaid
stateDiagram-v2
  [*] --> DETECTED
  DETECTED --> INVESTIGATING
  INVESTIGATING --> REMEDIATION_PROPOSED
  INVESTIGATING --> MANUAL_REVIEW: no safe template
  REMEDIATION_PROPOSED --> VALIDATING
  VALIDATING --> AWAITING_APPROVAL: all checks pass in isolation
  VALIDATING --> MANUAL_REVIEW: validation failed (execution blocked)
  AWAITING_APPROVAL --> REMEDIATING: approved + execute
  AWAITING_APPROVAL --> MANUAL_REVIEW: rejected
  REMEDIATING --> VERIFYING
  VERIFYING --> RESOLVED
  REMEDIATING --> FAILED_REMEDIATION: error → rollback
  VERIFYING --> FAILED_REMEDIATION: verification failed → rollback
  FAILED_REMEDIATION --> INVESTIGATING
  MANUAL_REVIEW --> RESOLVED: human note (+ freshness waiver for lost days)
  MANUAL_REVIEW --> INVESTIGATING
```

All transitions go through `incidents.transition()`, which rejects illegal edges
(`InvalidTransition` → HTTP 409) and writes an audit event. The API exposes server-computed
`allowed_actions` per incident; the UI renders only those buttons, and the server checks again.

**Severity** is deterministic and explained: base severity by category, +1 if ≥10% of the batch is
affected, +1 if a dashboard sits downstream, and −1 for a tiny blast radius. The rationale is stored
on the incident.

**De-duplication:** incidents are fingerprinted by `asset:category:columns:batch` (for missing
batches, the missing date). A repeat while still open increments `occurrence_count` instead of
opening a new incident.

### 3.3 Lineage and impact

`services/lineage.py` loads the graph from `lineage_edges` and runs BFS with shortest paths.
`classify_assets` derives health on every request. Nothing is cached, so the graph cannot go stale:

* **FAILED**: owns an open incident;
* **POTENTIALLY_IMPACTED**: reachable downstream of a failed asset (with `via`, `distance` and `path`);
* **UNKNOWN**: never materialised;
* **HEALTHY**: otherwise.

### 3.4 Investigator

`services/investigator/`:

1. `evidence.collect_context` adds run logs, run history, the check's trend and a deterministic remediation-feasibility assessment, each labelled `EV-xx`.
2. `rules.diagnose` builds a `Diagnosis` from persisted evidence only. It always runs.
3. `llm.build_messages` wraps evidence in `<untrusted_evidence>` (spoofed tags stripped) and includes the rules findings as a trusted cross-check.
4. The request goes through the AI gateway (§3.4.1). Only if it allows the call does `OllamaClient.diagnose` post to `/api/chat`, with `format = Diagnosis JSON schema` and the policy's sampling options.
5. Pydantic validates the response, and `check_grounding` rejects unknown evidence IDs, unknown assets or category disagreement.
6. The persisted `investigations` row records `engine` (`llm`/`rules`), model, latency, grounding report and fallback reason.
7. `remediation.recommend` (deterministic) picks the template, or decides manual review.

#### 3.4.1 AI gateway

`services/ai_gateway/` wraps every model call in a deterministic policy chain. The policy is
`pipelines/ai/policy.yaml`, validated by Pydantic (`policy.py`) and hashed. It reloads when the file changes.

| Step | Verdicts | Rule |
|---|---|---|
| enabled | pass / deny | `ORBIT_OLLAMA_ENABLED` or the request's `use_llm` |
| need | pass / skip | skip when the rule engine's confidence is in `need.skip_when_rules_confidence` (unless an operator forced the call) |
| injection | pass / warn / deny | regex screen of untrusted evidence (`guards.INJECTION_PATTERNS`); `rules_only` denies |
| redaction | pass / deny | email, phone, payment card (Luhn), IPv4, secrets → `[REDACTED:TYPE]`; types in `deny_on` deny |
| budget | pass / deny | estimated tokens (chars / 4) vs per-call cap and the daily budget (sum of `CALLED` decisions today) |
| routing | pass / deny | min tier by severity, context fit, residency; sorted by cost, tier, id |
| cache | pass / info | fingerprint = SHA-256 of policy hash, provider, model, messages, temperature, seed, output cap, schema hash |
| availability | pass / warn / fail | first allowed candidate actually served by Ollama |
| call | pass / fail | schema-validated JSON; provider token counts recorded when present |
| grounding | pass / fail | `check_grounding` (also applied to cache replays) |

Outcomes are `CALLED`, `CACHE_HIT`, `SKIPPED`, `DENIED` and `FAILED`. Anything other than a grounded
`CALLED`/`CACHE_HIT` is answered by the rule engine. Each evaluation is one `ai_decisions` row (step trace,
redaction and injection counts, tokens, cost, reference cost, fingerprint, policy version + SHA-256),
plus an `ai.decision` audit event by `system:ai-gateway`. Validated responses are stored in
`ai_response_cache`, keyed by fingerprint. The dry run executes the same chain up to (not including) the
call, then rolls back the session.

### 3.5 Remediation engine

| Template | Used for | Rule |
|---|---|---|
| `QUARANTINE_INVALID` | null-rate, FK, invalid values | rows matching the failed checks' predicates are quarantined with a reason code; refused if >50% of the batch |
| `DEDUPLICATE` | duplicate keys | collapse byte-identical copies; drop exact replays of published rows; quarantine every key with conflicting copies |
| `SAFE_TYPE_CAST` | schema drift | only if every value round-trips losslessly (`CAST(TRY_CAST(x) AS VARCHAR) = x`) and the change is not structural |
| `REPLAY_BATCH` | missing batch | only if upstream still retains the batch; replays through normal ingestion, so all checks apply |

Validate → approve → execute → verify, with hash pinning, idempotency and rollback. See the README
safety table for the full list of guarantees.

### 3.6 Concurrency and live updates

* `PLATFORM_LOCK` (re-entrant) serialises cycles, simulations, remediation and reset. The API refuses a second simulation with 409 instead of queueing silently.
* SQLite runs in WAL mode, so reads continue during a cycle.
* `/api/events` streams `audit_events` as server-sent events, resuming from `Last-Event-ID`. Streams are capped at 45 s so reload and shutdown are never blocked; `EventSource` reconnects transparently. The UI invalidates its query cache (debounced) on each event and also polls every 15 s as a safety net.

## 4. Frontend

* Next.js App Router, rendered on the client. Cache Components is disabled: there is no server data and the API is external.
* TanStack Query for server state; one `LiveProvider` subscribes to SSE.
* React Flow lineage with a deterministic layered layout (longest-path rank, barycentre ordering; no layout dependency).
* Recharts with a palette **validated** for colour-vision deficiency and contrast in both themes ([design-system.md](design-system.md)). Status colours always come with an icon and a label.
* Every view has loading (skeleton), empty and error states; API errors show the backend's `code` and `message`.
