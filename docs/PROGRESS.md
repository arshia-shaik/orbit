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
- ✅ REST API: 32 endpoints, error envelope, pagination, OpenAPI, read-only mode
- ✅ Alembic migrations (4 revisions)
- ✅ Console: Mission Control, Pipelines (+ run detail), Lineage, Incidents (+ workbench), AI Investigator, AI Governance, Chaos Lab, Settings

## P1: differentiation
- ✅ Investigator: evidence → rules → optional Ollama (structured output) → grounding → honest labelling
- ✅ AI gateway: versioned policy (need gate, injection screen, redaction, residency, budget, routing, fingerprint cache), decision ledger + audit, dry run, AI Governance page
- ✅ Six fault scenarios + healthy control, three intensities each, seeded
- ✅ Live updates over SSE (resumable, lifetime-capped) with a polling fallback
- ✅ Isolated remediation validation with row accounting

- ✅ Guided demo ("Watch a recovery"): drives the real API end to end, presenter-paced (Next button or right arrow after each step, no fixed delays), and pauses for human approval
- ✅ Architecture page: interactive data-plane / control-plane diagram with guarantees and code paths
- ✅ Mission Control hero: platform verdict, orbit map of all 23 assets (live health) and a per-layer ledger
- ✅ Visual system: glass surfaces with cursor spotlight, aurora backdrop, Space Grotesk display type, count-up KPIs, glowing lineage/lifecycle state; status green re-validated for colour-vision deficiency
- ✅ Data sources page: the journey of a delivery, the five (simulated, labelled) sources with live last-delivery status, the file-plus-contract integration that works today (example contract validated against the real schema), and planned connectors labelled "not built yet"
- ✅ Presentation script and technology guide (docs/presentation-script.md); long dashes removed from all UI text, backend messages and docs
- ✅ Overview rewritten for first-time viewers: plain-language verdict and next action, a live four-step "How ORBIT works" strip that doubles as navigation, a map legend, readable activity, engineer metrics collapsed, plain category and layer names, task-named sidebar
- ✅ Design review pass: mobile card layouts for incidents and pipelines, incident posture strip (open, critical + high, resolved, median time to resolve, median detection), one-line page descriptions, no wrapping in the pipelines table, lineage minimap hidden on phones

## P2: advanced
- ✅ Approved execution, downstream replay, verification, rollback, idempotency, hash pinning
- ✅ Benchmarks (measured): docs/benchmarks.md
- ✅ Investigator evaluation (16 labelled cases + prompt-injection probe): docs/evaluation.md
- ✅ Read-only showcase mode (API 403s + UI banner)
- ⬜ Public hosting of the showcase (plan in docs/deployment.md)
- ⬜ Docker images built locally: Docker Desktop was not running during development. The compose file validates, the entrypoint and standalone build were verified outside containers, and CI builds the images.
- ✅ LLM path against real pulled models: Ollama 0.40 with llama3.1:8b and llama3.2:3b on the dev machine (CPU). First live call: grounded diagnosis citing 5 evidence items in ~3 min, $0.00 (cloud reference ~$0.014); identical request replayed from the cache in 0.4 s. Evaluation re-run live: model called for 6 of 18 incidents, 6/6 grounded, all decisions and recoveries unchanged
- ✅ Statistical volume-anomaly detection: robust z (median/MAD) on new distinct keys + 20% practical floor, per-contract config, partial-export scenario, archive replay with re-validation, workbench chart

## Verification log (latest)
- Backend: 119 tests passing (unit, integration, end-to-end over HTTP), 34 of them for the AI gateway; ruff clean.
- Frontend: eslint clean, `tsc --noEmit` clean, `next build` (standalone) succeeds.
- Browser E2E (`apps/web/e2e/demo-flow.mjs`): Chaos Lab → investigate → validate → approve → execute → RESOLVED, with server state confirmed and no console errors.
- Browser E2E (`apps/web/e2e/guided-demo.mjs`): one click runs the guided demo; it pauses for approval, then resolves (~26 s), with server state confirmed and no console errors.
- Browser E2E (`apps/web/e2e/governance.mjs`): the AI Governance page renders the real ledger, shows the remote model blocked by residency, and a dry run returns a trace while writing nothing.
- Benchmarks: 10k / 100k / 1M orders measured. Evaluation: 19/19 detection, 18/18 grounded, 18/18 decisions, 14/14 recoveries.
- AI gateway evaluation: redaction 21/22 precision, 21/22 recall (labelled corpus), 0 redactions on 135 real evidence items, 16/16 injection strings, 0/1252 false flags, 18/18 reproducible decisions.
