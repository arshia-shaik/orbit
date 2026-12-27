# API reference

The FastAPI app generates interactive OpenAPI docs at **`/docs`** (Swagger) and **`/redoc`**.
This page summarises the conventions and every endpoint.

## Conventions

| | |
|---|---|
| Base URL | `http://localhost:8000` |
| Errors | `{"error": {"code": "...", "message": "...", "details": {...}}}` for every 4xx/5xx |
| Pagination | `?page=1&page_size=25` (max 200) → `{"items", "total", "page", "page_size"}` |
| Attribution | optional `X-Orbit-Actor: user:<name>` header; it must match `^[a-z]+:[A-Za-z0-9._@-]{1,48}$` and is recorded in the audit log |
| Idempotency | `POST /api/remediations/{id}/execute` accepts `Idempotency-Key`; repeats return the original execution with `replayed: true` |
| Read-only mode | with `ORBIT_READ_ONLY=true`, every mutating endpoint returns `403 read_only` |
| Identifiers | path IDs must match `^[A-Za-z0-9_\-:.]{1,96}$` (else 422) |
| Timing | every response has a `Server-Timing: app;dur=<ms>` header |

### Error codes

| HTTP | code | Meaning |
|---|---|---|
| 404 | `not_found` | unknown asset, pipeline, run, incident, plan or simulation |
| 409 | `invalid_transition` | the incident state machine forbids the action (e.g. approving before validation) |
| 409 | `remediation_conflict` | plan not in the required state, input changed since validation, idempotency key reused |
| 409 | `busy` | a simulation or platform job is already running |
| 409 | `not_initialised` | sandbox not bootstrapped yet; call `POST /api/demo/reset` |
| 403 | `read_only` | showcase deployment |
| 422 | `validation_error` · `unknown_scenario` · `invalid_actor` | bad input |
| 500 | `internal_error` | unexpected; details are in the server logs, never leaked |

## Endpoints

### Platform
| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | DB, baseline integrity, LLM availability (cached 30 s), business date, busy flag |
| GET | `/api/overview?range=7d\|14d\|30d\|all` | KPIs + chart series, all aggregated from persisted records |
| GET | `/api/settings` | non-secret runtime configuration, data profile, contracts |
| GET | `/api/audit?incident_id=&simulation_id=&actor=` | paginated audit trail, newest first |
| GET | `/api/events?after=<id>` | **SSE** stream of audit events (`event: audit`), resumable via `Last-Event-ID` |

### Catalogue
| Method | Path | Description |
|---|---|---|
| GET | `/api/assets?asset_type=&status=` | assets with derived health and check pass rate |
| GET | `/api/assets/{id}` | metadata, upstream/downstream, checks with history, recent runs, incidents, contract schema, data preview (PII-masked) |
| GET | `/api/lineage` | nodes (with health) + edges + status summary |
| GET | `/api/lineage/{id}/traverse` | upstream and downstream closure with shortest paths and server-side traversal time |
| GET | `/api/pipelines` | pipelines with last run, success rate, avg duration, recent statuses |
| GET | `/api/pipelines/{id}` | one pipeline |
| GET | `/api/pipelines/{id}/runs?status=` | paginated run history |
| GET | `/api/runs/{id}` | run detail: structured logs, check results, incident IDs, retry chain |

### Incidents and remediation
| Method | Path | Description |
|---|---|---|
| GET | `/api/incidents?open=true&status=&severity=&category=&asset_id=` | paginated incidents |
| GET | `/api/incidents/{id}` | workbench payload: evidence, investigations, plans + executions, timeline, run, results, `allowed_actions` |
| POST | `/api/incidents/{id}/investigate` | body `{"use_llm": bool?}` → investigation + proposed plan (or manual review) |
| POST | `/api/incidents/{id}/resolve` | body `{"note"}`; MANUAL_REVIEW only (records a freshness waiver for lost days) |
| GET | `/api/remediations/{id}` | plan + execution |
| POST | `/api/remediations/{id}/validate` | run in isolation and re-check → VALIDATED / VALIDATION_FAILED |
| POST | `/api/remediations/{id}/approve` | body `{"comment"?}`; requires VALIDATED and unchanged inputs |
| POST | `/api/remediations/{id}/reject` | body `{"reason"}` → incident to MANUAL_REVIEW |
| POST | `/api/remediations/{id}/execute` | requires APPROVED; publishes, replays downstream models, verifies, rolls back on failure |

### AI governance
| Method | Path | Description |
|---|---|---|
| GET | `/api/ai/policy` | active gateway policy (version, SHA-256, rules) and the model registry with residency verdicts |
| GET | `/api/ai/summary` | totals from the decision ledger: outcomes, calls avoided, redactions, injection flags, spend vs hosted reference, tokens today vs budget |
| GET | `/api/ai/decisions?incident_id=&outcome=` | paginated decision ledger, newest first |
| GET | `/api/ai/decisions/{id}` | one decision with its full step trace |
| POST | `/api/ai/dry-run` | body `{"incident_id"}` → what the gateway would do; calls nothing, writes nothing (allowed in read-only mode) |

### Chaos Lab
| Method | Path | Description |
|---|---|---|
| GET | `/api/simulations/scenarios` | scenario catalogue with per-intensity descriptions |
| POST | `/api/simulations` | body `{"scenario", "intensity": "low\|medium\|high", "seed"?}` → **202**, runs asynchronously |
| GET | `/api/simulations` | recent simulations |
| GET | `/api/simulations/{id}` | simulation, its audit events (progress) and the incidents it produced |
| POST | `/api/demo/reset` | verify baseline hashes, rebuild the sandbox, replay healthy history (synchronous, ~15 s) |

## Example: the full recovery loop with curl

```bash
API=http://localhost:8000
SIM=$(curl -s -X POST $API/api/simulations -H 'Content-Type: application/json' \
      -d '{"scenario":"duplicate_orders","intensity":"medium"}' | jq -r .id)
sleep 3
INC=$(curl -s $API/api/simulations/$SIM | jq -r '.incidents[0].id')
PLAN=$(curl -s -X POST $API/api/incidents/$INC/investigate | jq -r .plan.id)
curl -s -X POST $API/api/remediations/$PLAN/validate | jq '.validation.accounting'
curl -s -X POST $API/api/remediations/$PLAN/approve -H 'X-Orbit-Actor: user:alex' \
     -H 'Content-Type: application/json' -d '{"comment":"counts verified"}' | jq .status
curl -s -X POST $API/api/remediations/$PLAN/execute -H 'Idempotency-Key: demo-1' | jq '{replayed, incident_status}'
```
