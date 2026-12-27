# Build progress

A resumable checklist. ✅ means implemented **and** verified by running it. ⬜ means not done.

## P0: must work
- ✅ Deterministic generator (seeded; 10k orders / 14 days by default; scales to 1M+)
- ✅ YAML data contracts → generated quality checks
- ✅ Write-audit-publish ingestion, idempotent ledger, atomic writes, immutable raw layer
- ✅ DuckDB SQL transformations (4 models) with row-count checks
- ✅ Run metadata, structured run logs, retries recorded as separate runs
- ✅ Incident detection, fingerprint dedupe, explainable severity, evidence capture
- ✅ Lineage graph + impact propagation (failed / potentially impacted / healthy / unknown)
- ✅ REST API: 27 endpoints, error envelope, pagination, OpenAPI, read-only mode
- ✅ Alembic migrations (2 revisions)
- ✅ Console: Mission Control, Pipelines (+ run detail), Lineage, Incidents (+ workbench), AI Investigator, Chaos Lab, Settings

## P1: differentiation
- ✅ Investigator: evidence → rules → optional Ollama (structured output) → grounding → honest labelling
- ✅ Five fault scenarios + healthy control, three intensities each, seeded
- ✅ Live updates over SSE (resumable, lifetime-capped) with a polling fallback
- ✅ Isolated remediation validation with row accounting

- ✅ Guided demo ("Watch a recovery"): drives the real API end to end and pauses for human approval
- ✅ Architecture page: interactive data-plane / control-plane diagram with guarantees and code paths
- ✅ Mission Control hero: platform verdict, orbit map of all 23 assets (live health) and a per-layer ledger
- ✅ Visual system: glass surfaces with cursor spotlight, aurora backdrop, Space Grotesk display type, count-up KPIs, glowing lineage/lifecycle state; status green re-validated for colour-vision deficiency
- ✅ Design review pass: mobile card layouts for incidents and pipelines, incident posture strip (open, critical + high, resolved, median time to resolve, median detection), one-line page descriptions, no wrapping in the pipelines table, lineage minimap hidden on phones

## P2: advanced
- ✅ Approved execution, downstream replay, verification, rollback, idempotency, hash pinning
- ✅ Benchmarks (measured): docs/benchmarks.md
- ✅ Investigator evaluation (16 labelled cases + prompt-injection probe): docs/evaluation.md
- ✅ Read-only showcase mode (API 403s + UI banner)
- ⬜ Public hosting of the showcase (plan in docs/deployment.md)
- ⬜ Docker images built locally: Docker Desktop was not running during development. The compose file validates, the entrypoint and standalone build were verified outside containers, and CI builds the images.
- ⬜ LLM path against a real pulled model (tested against a mocked Ollama; no model on the dev machine)
- ⬜ Statistical volume-anomaly detection (stretch)

## Verification log (latest)
- Backend: 73 tests passing (unit, integration, end-to-end over HTTP); ruff clean.
- Frontend: eslint clean, `tsc --noEmit` clean, `next build` (standalone) succeeds.
- Browser E2E (`apps/web/e2e/demo-flow.mjs`): Chaos Lab → investigate → validate → approve → execute → RESOLVED, with server state confirmed and no console errors.
- Browser E2E (`apps/web/e2e/guided-demo.mjs`): one click runs the guided demo; it pauses for approval, then resolves (~26 s), with server state confirmed and no console errors.
- Benchmarks: 10k / 100k / 1M orders measured. Evaluation: 16/16 detection, 15/15 grounded, 15/15 decisions, 12/12 recoveries.
