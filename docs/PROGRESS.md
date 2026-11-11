# Build progress

Resumable checklist. ✅ = implemented **and** verified by running it.

## P0
- ✅ Deterministic generator (seeded; 10k orders / 14 days default; scalable profile)
- ✅ Data contracts (YAML) → generated quality checks
- ✅ Write-audit-publish ingestion (raw → audit → clean), idempotent ledger, atomic writes
- ✅ DuckDB SQL transformations (4 models) + row-count checks
- ✅ Run metadata, structured run logs, retries as separate runs
- ✅ Incident detection, fingerprint dedupe, severity classification, evidence capture
- ✅ Lineage graph + impact propagation (FAILED / POTENTIALLY_IMPACTED / HEALTHY / UNKNOWN)
- ✅ REST API (FastAPI, Pydantic, error envelope, pagination, OpenAPI, read-only mode)
- ✅ Alembic migrations
- ✅ Frontend: shell, Mission Control, lineage, incidents, pipelines, chaos lab, investigator, settings

## P1
- ✅ AI investigator: evidence → rules → optional Ollama (structured output) → grounding check → honest labelling
- ✅ All five chaos scenarios (+ healthy control), 3 intensities, seeded
- ✅ SSE live updates
- ✅ Safe remediation validation in isolation

## P2
- ✅ Approved execution, downstream replay, verification, rollback, idempotency
- ✅ Benchmarks (measured; see docs/benchmarks.md)
- ⬜ Public showcase deployment (documented plan; read-only mode implemented)

## Verification log
- Backend: 71 tests passing (unit, integration, end-to-end); ruff clean.
