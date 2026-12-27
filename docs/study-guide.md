# ORBIT study guide: everything you need to answer questions

This is the deep version. Read [presentation-script.md](presentation-script.md) first for the demo
flow; use this file to prepare for follow-up questions. Every number and name here was checked
against the code.

**Contents**
1. The project in one page
2. Architecture
3. The data: datasets, columns, volumes
4. The data plane, step by step
5. Quality checks (all of them)
6. Incidents: detection, severity, lifecycle
7. Lineage and impact
8. The investigator
9. The AI gateway
10. Remediation and safety
11. Volume anomaly detection (the statistics)
12. The database (all 19 tables)
13. The API (all 32 endpoints)
14. The frontend
15. Testing, evaluation, benchmarks
16. Engineering decisions and trade-offs
17. Bugs found and fixed
18. Scaling to production
19. Question bank (with answers)
20. Glossary

---

## 1. The project in one page

**What:** an AI-assisted data reliability platform. It checks every data delivery before it is
used, holds bad data back, explains failures with evidence, and repairs them only after a human
approves. A deterministic AI gateway controls when an AI model may be used.

**Why it exists:** dashboards are only as good as the pipelines feeding them. Broken deliveries
(changed types, duplicates, missing values, missing or partial files) silently corrupt business
numbers. ORBIT stops that at the door and makes recovery safe and auditable.

**Scope:** a single-machine prototype with a realistic simulated company ("Lumen Commerce"):
5 source datasets, 9 pipelines, 23 tracked data assets, 4 SQL models, 2 dashboards.

**Key numbers:** 32 API endpoints, 19 database tables, 119 backend tests, 3 browser tests,
19 of 19 labelled failure cases detected, 14 of 14 automatic fixes verified, 1 million rows
checked in about 0.66 seconds, $0.00 spent on AI.

**Three principles:**
1. **Write-audit-publish:** data is checked before it becomes visible, never after.
2. **Explain, never act:** AI only writes explanations; fixes come from a fixed safe list.
3. **Human in the loop:** nothing changes data without an approval that is recorded.

---

## 2. Architecture

```
                         ┌──────────────── WEB CONSOLE (Next.js) ────────────────┐
                         │ Overview · Data sources · Pipelines · Data map ·       │
                         │ Incidents · AI Investigator · AI Governance · Chaos Lab│
                         └───────────────▲────────────────────────▲───────────────┘
                                REST (JSON)│              Server-Sent Events│
┌────────────────────────────────── API (FastAPI) ──────────────────────────────────┐
│                                                                                    │
│  CONTROL PLANE                                                                     │
│  incident detector ─► lifecycle (10 states) ─► lineage impact ─► investigator ─►   │
│        ▲                                                         │ AI gateway ─► Ollama (local)
│        │                                                         ▼                 │
│        │                                  remediation: validate ─► approve ─► execute ─► verify
│        │                                                                            │
│  DATA PLANE                                                                        │
│  landing ─► raw ─► contract audit ─┬─ pass ─► clean ─► SQL models ─► dashboards    │
│  (files)   (copy)   (DuckDB)       └─ fail ─► HELD (batch stays in raw)            │
│                                                                                    │
│  audit trail (append-only) · SQLite (operational metadata) · Parquet (data files)  │
└────────────────────────────────────────────────────────────────────────────────────┘
```

**Two halves:**
* **Data plane** (`orbit/services/pipelines.py`, `quality.py`, `workspace.py`): moves and checks data.
  Data lives in Parquet files; DuckDB runs checks and SQL models in-process.
* **Control plane** (`incidents.py`, `lineage.py`, `investigator/`, `ai_gateway/`, `remediation.py`):
  reacts to failures. Its state lives in SQLite through SQLAlchemy.

**Where things live (repository):**
```
apps/api/orbit/        FastAPI app and all services
  api/routes/          platform, catalog, incidents, ai (HTTP layer)
  services/            generator, contracts, quality, pipelines, orchestrator, lineage,
                       incidents, investigator/, ai_gateway/, remediation, simulator, metrics
  evaluate.py          labelled evaluation  ·  evaluate_gateway.py  ·  bench.py  benchmarks
apps/api/migrations/   Alembic migrations (4)
apps/api/tests/        unit, integration, end_to_end
apps/web/src/          Next.js console (app/ pages, components/, lib/)
apps/web/e2e/          browser tests (puppeteer)
pipelines/contracts/   YAML data contracts (5)
pipelines/transformations/  SQL models (4)
pipelines/ai/policy.yaml    AI gateway rules
data/                  generated baseline, sandbox workspace, orbit.db (not in git)
docs/                  architecture, api, decisions, evaluation, benchmarks, guides
```

**Concurrency:** one process; a `PLATFORM_LOCK` serialises anything that changes data (cycles,
investigations, remediation) so two operations can never interleave on the same files.
Simulations run on a background thread; the API returns 202 immediately.

**Live updates:** every state change writes an audit event; `/api/events` streams them as
Server-Sent Events (resumable with `Last-Event-ID`, each connection capped at 45 s so it never
blocks shutdown), with a polling fallback in the browser.

---

## 3. The data: datasets, columns, volumes

Simulated by `services/generator.py` from a fixed seed (42), so every run produces identical data.
Profile: 2,000 customers, 200 products, 10,000 historic orders over 14 business days starting
2026-10-01 (about 714 orders a day, one payment per order).

| Dataset | Delivery | Key | Columns (! = required) | References |
|---|---|---|---|---|
| customers | one snapshot | customer_id | customer_id!, email!, region, signup_date!, customer_segment! | none |
| products | one snapshot | product_id | product_id!, category!, price! | none |
| inventory | one snapshot | product_id | product_id!, available_quantity!, updated_at! | products |
| orders | every day | order_id | order_id!, customer_id!, product_id!, order_timestamp!, quantity!, total_amount!, order_status! | customers, products |
| payments | every day | payment_id | payment_id!, order_id!, payment_timestamp!, amount!, payment_status! | orders |

**Source systems (as labelled in the app):** Storefront OLTP (customers, orders), PIM (products),
WMS (inventory), payment processor (payments).

**The 23 assets** (what the data map shows): 5 sources, 5 raw tables, 5 clean tables,
4 transformation jobs, 2 analytics models (customer_analytics, revenue_mart),
2 dashboards (executive_dashboard, inventory_dashboard).

**The 4 SQL models** (`pipelines/transformations/`):
* `customer_analytics`: lifetime value and activity per customer (customers + orders).
* `revenue_mart`: daily revenue by category, reconciled against captured payments (orders + payments + products).
* `executive_dashboard`: top-line KPIs per day (from revenue_mart).
* `inventory_dashboard`: stock position per category with low-stock flags (inventory + products).

**Baseline and sandbox:** the generator writes an immutable **baseline** with a hashed manifest.
The **sandbox** is restored from it (hashes verified) and replays 14 healthy days, so every demo
starts from the same known-good state. "Reset demo" repeats that.

---

## 4. The data plane, step by step

For each delivery (`run_ingestion` in `pipelines.py`):
1. **Detect** files in `landing/<source>/`. A file whose SHA-256 matches an already-processed batch
   is skipped (idempotent: re-sending the same file does nothing).
2. **Copy** it unchanged to `raw/` (atomic: write a temp file, then rename). Raw is never edited.
3. **Audit:** run every contract check in DuckDB over the batch (section 5), plus the statistical
   volume check against published history.
4. **Decide:**
   * every blocking check passed → **publish** to `clean/` (conformed to contract types and column order);
   * any blocking check failed → **HELD**: nothing is published, a stale copy of that batch is removed
     from clean, and incidents are opened.
5. **Record** everything: a pipeline run, structured run logs, one quality result per check, and a
   row in the ingestion ledger (`ingested_batches`) with status PUBLISHED / HELD / REMEDIATED.
6. **Freshness:** for daily sources, check that every business date up to today has a delivery
   (human-waived gaps count as delivered).
7. **Transform:** rebuild the 4 SQL models from clean data only, each with a row-count check.

**Retries:** unexpected errors are retried up to 2 times; each retry is a separate run linked to the first.

**Layers in the workspace:** `landing/` (as delivered) → `raw/` (immutable copy) → `clean/`
(published, trusted) plus `quarantine/` (rows removed by a fix), `archive/` (what the upstream
system retains, used for replays) and `remediation/<plan>/` (isolated validation copies).

---

## 5. Quality checks (all of them)

Generated from each YAML contract by `define_checks` and run as SQL in DuckDB.

| Check | What it tests | Severity |
|---|---|---|
| SCHEMA | column names and types match the contract | blocking |
| UNIQUE | the key is unique inside the batch **and** against already-published data | blocking |
| NOT_NULL | required columns have no nulls | blocking |
| NULL_RATE | optional columns stay under a maximum null rate | blocking |
| ACCEPTED_VALUES | values come from an allowed list (e.g. order_status) | blocking |
| RANGE | numbers within min/max (e.g. quantity ≥ 1, amount ≥ 0) | blocking |
| FOREIGN_KEY | references exist in published master data | blocking or warn (per contract) |
| FRESHNESS | a delivery exists for every expected business date | blocking |
| VOLUME | new distinct keys are in line with the source's own history | blocking (per contract) |
| ROW_COUNT | SQL model output is not empty | blocking |

An **orders** batch runs 14 checks in the audit (schema, uniqueness, 7 not-null, accepted values,
2 ranges, 2 foreign keys) plus freshness and volume.

**The uniqueness check is the subtle one.** It distinguishes surplus copies inside the batch,
copies whose contents **disagree** (never auto-resolved), keys already published earlier, and how
many of those are exact replays.

**Key design point:** row-level checks are SQL predicates (`invalid_row_predicate`). The **same
predicates** are used to quarantine rows during a fix, so "what failed" and "what gets removed"
can never drift apart.

Every result stores the observed value, threshold, failing-row count and a **sanitised** sample of
offending rows (emails masked, control characters stripped, values capped). That becomes evidence.

---

## 6. Incidents: detection, severity, lifecycle

**Detection** (`open_incidents_for_failures`): blocking failures are grouped by (asset, category).
Each group gets a **fingerprint** (asset, category, columns, batch). If an open incident already has
that fingerprint, its occurrence count goes up instead of opening a duplicate.

**Categories:** check type → category: SCHEMA → Format changed (SCHEMA_DRIFT), UNIQUE → Duplicate
records, NOT_NULL / NULL_RATE → Missing values, FOREIGN_KEY → Broken references, FRESHNESS →
Delivery missing, ACCEPTED_VALUES / RANGE → Invalid values, ROW_COUNT → Empty output,
VOLUME → Partial delivery.

**Severity** is deterministic and explained on the incident page:
* start from the category's base (high for format change, missing delivery, empty output; medium otherwise);
* **+1** if 10% or more of the batch is affected (or the whole batch is unusable);
* **+1** if a business dashboard is downstream;
* **−1** for a tiny blast radius (under 0.1% of rows and no dashboard), except format changes and missing deliveries.

**Detection latency** = time from the file landing to the incident being saved (typically under a second).

**Lifecycle** (enforced on the server; any other move is rejected and audited):
```
DETECTED ─► INVESTIGATING ─┬─► REMEDIATION_PROPOSED ─► VALIDATING ─► AWAITING_APPROVAL ─► REMEDIATING ─► VERIFYING ─► RESOLVED
                           └─► MANUAL_REVIEW ─► RESOLVED (with a human note)
REMEDIATING / VERIFYING ─► FAILED_REMEDIATION ─► INVESTIGATING | REMEDIATION_PROPOSED | MANUAL_REVIEW
```
The UI only shows buttons for actions the server says are allowed (`allowed_actions`).

---

## 7. Lineage and impact

* Lineage is a directed graph of the 23 assets (`lineage_edges`), declared by the catalog.
* **Impact** is a breadth-first traversal downstream from the failed asset, with the shortest path to
  each impacted asset and its distance in hops.
* Health classes: **FAILED** (has an open incident), **POTENTIALLY_IMPACTED** (downstream of a failure:
  a risk signal, not proof of corruption), **HEALTHY**, **UNKNOWN**.
* Because held batches are never published, downstream tables keep serving the last good data; "at
  risk" means "stale or would have been wrong", not "already wrong".

---

## 8. The investigator

`services/investigator/` runs when someone clicks **Investigate**:
1. **Collect evidence**, each item labelled `EV-01`, `EV-02`…: failed checks, schema diff, sample
   rows, run metadata, lineage impact, run logs, run history, the check's trend, and a deterministic
   remediation-feasibility assessment.
2. **Rules diagnose** (`rules.py`): a category-specific rule writes a summary, root cause, risks,
   remediation text and a confidence label, built only from evidence. It **always** runs.
3. **AI gateway** decides whether a model may also be asked (section 9).
4. If called, the model gets the evidence inside an `<untrusted_evidence>` block (spoofed tags
   stripped) plus the rules' findings as a trusted cross-check, and must answer in a strict JSON schema.
5. **Validation:** the answer must parse as the schema, and **grounding** must pass: every cited
   evidence ID and asset exists, at least one citation, and the category matches the detector.
   Otherwise it is discarded and the rules' answer is used, with the reason shown.
6. **Recommendation** (`remediation.recommend`): chosen by rules, never by the model.

Confidence is a qualitative label (low / medium / high), not a calibrated probability.

---

## 9. The AI gateway

`services/ai_gateway/` and the rules file `pipelines/ai/policy.yaml` (version 3). Every model
call passes ten steps; the first "no" stops it and the rules answer.

| # | Step | Question group | Rule |
|---|---|---|---|
| 1 | enabled | Is AI needed? | model calls switched on in config |
| 2 | need | Is AI needed? | skip if the rules are already **high** confidence (unless an operator forces it) |
| 3 | injection | Is the data safe? | scan untrusted evidence for 6 injection patterns; if found, rules only |
| 4 | redaction | Is the data safe? | replace emails, phone numbers, card numbers (Luhn-checked), IPv4, secrets with `[REDACTED:TYPE]`; a secret blocks the call |
| 5 | budget | Allowed and affordable? | max 6,000 input tokens per call, 1,024 output, 200,000 per day |
| 6 | routing | Allowed and affordable? | minimum tier by severity (critical/high → standard), context must fit, residency must allow; cheapest first |
| 7 | cache | Can we trust it? | SHA-256 fingerprint of policy hash + model + prompt + settings; a hit is replayed with no call |
| 8 | availability | Allowed and affordable? | first allowed model actually served by Ollama; otherwise fall through |
| 9 | call | Can we trust it? | temperature 0, seed 7, output cap; answer must match the schema |
| 10 | grounding | Can we trust it? | citations must exist (also applied to cache replays) |

**Model registry:** `local-small` = llama3.2:3b (small tier), `local-standard` = llama3.1:8b
(standard), `hosted-large` = cloud reference model (blocked: residency allows only local; used to
report what a paid model would have cost).

**Outcomes:** CALLED, CACHE_HIT, SKIPPED, DENIED, FAILED. Every evaluation is one row in
`ai_decisions` (step trace, redaction and injection counts, tokens, cost, cloud reference cost,
fingerprint, policy version and SHA-256) plus an `ai.decision` audit event. The **dry run** endpoint
runs the same chain without calling or saving anything.

**Live results on this machine:** first real call took about 3 minutes on CPU, cited 5 evidence
items, passed grounding, cost $0.00 (cloud reference about $0.014); the identical request replayed
from the cache in 0.4 seconds. Full evaluation with the model: called for 6 of 18 incidents,
6 of 6 grounded.

**Why it is deterministic:** no step uses a model. The same policy, evidence and registry always
produce the same decision and the same fingerprint (verified 18 of 18 in the evaluation).

---

## 10. Remediation and safety

**The four templates (the only fixes ORBIT can ever apply):**
| Template | Used for | What it does | Refuses when |
|---|---|---|---|
| DEDUPLICATE | duplicate records | collapse identical copies to one row; drop exact replays of already-published rows; quarantine keys whose copies disagree | (never guesses a winner) |
| QUARANTINE_INVALID | missing values, invalid values, broken references | move failing rows (same predicates as the checks) to quarantine, publish the rest | more than 50% of the batch is invalid |
| SAFE_TYPE_CAST | format changed | cast drifted columns back to the contract type | any value would not survive a round-trip (e.g. legacy IDs "CUST-000123") |
| REPLAY_BATCH | missing delivery, partial delivery | re-deliver the batch from the upstream archive through normal ingestion | the archive doesn't have it (or, for volume, the archived version is also out of range) |

**The safety chain:**
1. **Validate in isolation:** the fix runs on a copy in `remediation/<plan>/`; every contract check
   re-runs on the result; **row accounting** must balance (input rows = kept + quarantined + collapsed + already published). No silent loss.
2. **Hash pinning:** the plan stores the content hash of the input it validated. Approval and
   execution re-check it; if the held batch or the candidate changed, it must be re-validated.
3. **Human approval:** recorded with the approver's identity and comment. Rejection sends the incident to manual review.
4. **Execute once:** the database allows one execution per plan (unique constraint) and the
   `Idempotency-Key` header makes retries return the same result instead of running twice.
5. **Backup, publish, replay, verify:** snapshot the clean partitions, publish, rebuild downstream
   models, then re-audit the published data from disk and check model row counts and freshness.
6. **Automatic rollback** if verification fails, back to the snapshot.

**Manual review** is the honest answer when a fix would require guessing; a human resolves it with
a note. A permanently lost day gets an audited **freshness waiver** so it stops re-alerting.

---

## 11. Volume anomaly detection (the statistics)

**Problem:** a partial export (most of the day missing) has only valid rows, so no row-level check fails.

**Measure:** **new** distinct primary keys in the batch (keys not already published). Duplicates and
re-sent rows are excluded because the uniqueness check already reports them.

**Baseline:** the same source's last 14 **published or remediated** batches (held batches never
pollute it). Not evaluated until 5 batches exist.

**Test:**
* median and MAD (median absolute deviation) of the history;
* σ̂ = 1.4826 × MAD (falls back to 1.2533 × mean absolute deviation when MAD is 0; at least 1);
* z = (today − median) / σ̂;
* anomaly only if **|z| > 3.5 AND |change| ≥ 20%** (both statistically unusual and practically large).

**Why both conditions:** the simulated data is almost exactly 714 orders a day, so MAD is 0 and a
z-score alone would flag a one-row change. On real data, the 20% floor stops trivial alarms.

**Why median/MAD instead of mean/standard deviation:** outliers drag the mean and inflate the
standard deviation, hiding the very anomalies you want to catch. Median and MAD are robust.

**Not built yet:** day-of-week seasonality (needs per-weekday baselines and more history).

---

## 12. The database (all 19 tables)

Managed by Alembic (4 migrations). Enumerations are strings guarded by CHECK constraints, so the
schema documents itself and ports to Postgres.

| Table | Holds |
|---|---|
| assets | the 23 data assets, type, owner, location, row counts |
| lineage_edges | upstream → downstream edges between assets |
| pipelines | the 9 pipelines (5 ingestion, 4 transformation) |
| pipeline_runs | every run: status, trigger, attempt, rows in/out/rejected, durations |
| run_logs | structured log lines per run |
| ingested_batches | the ingestion ledger: content hash, status, row and key counts |
| quality_checks | every defined check |
| quality_results | every check execution and its outcome |
| incidents | incidents with category, severity, status, fingerprint, impact |
| incident_evidence | evidence items (EV-xx) per incident |
| investigations | diagnoses: engine (rules/llm), model, result, grounding, fallback reason |
| ai_decisions | the AI gateway ledger, one row per evaluated request |
| ai_response_cache | validated model answers keyed by fingerprint |
| remediation_plans | proposed fixes, validation result, input hash, decision |
| remediation_executions | one per plan: steps, verification, idempotency key |
| audit_events | append-only history of every action, with actor |
| simulation_runs | Chaos Lab runs and their results |
| freshness_waivers | human-acknowledged lost delivery dates |
| workspace_state | current business date and last sync |

---

## 13. The API (all 32 endpoints)

| Area | Endpoints |
|---|---|
| Platform | `GET /api/health`, `GET /api/overview`, `GET /api/settings`, `GET /api/audit`, `GET /api/events` (SSE), `POST /api/demo/reset` |
| Catalogue | `GET /api/assets`, `GET /api/assets/{id}`, `GET /api/lineage`, `GET /api/lineage/{id}/traverse`, `GET /api/pipelines`, `GET /api/pipelines/{id}`, `GET /api/pipelines/{id}/runs`, `GET /api/runs/{id}` |
| Incidents | `GET /api/incidents`, `GET /api/incidents/{id}`, `POST /api/incidents/{id}/investigate`, `POST /api/incidents/{id}/resolve` |
| Remediation | `GET /api/remediations/{id}`, `POST .../validate`, `POST .../approve`, `POST .../reject`, `POST .../execute` |
| Chaos Lab | `GET /api/simulations/scenarios`, `POST /api/simulations` (202, async), `GET /api/simulations`, `GET /api/simulations/{id}` |
| AI governance | `GET /api/ai/policy`, `GET /api/ai/summary`, `GET /api/ai/decisions`, `GET /api/ai/decisions/{id}`, `POST /api/ai/dry-run` |

Conventions: a consistent error envelope (`{error: {code, message, details}}`), pagination, an
`X-Orbit-Actor` header for who did what, a read-only showcase mode that rejects every change with 403,
and interactive docs at http://localhost:8000/docs.

---

## 14. The frontend

* Next.js 16 (App Router) with React 19 and TypeScript; client-rendered pages calling the API.
* TanStack Query handles fetching, caching and refetching; Server-Sent Events push live audit events.
* React Flow draws the data map; Recharts draws charts; Radix provides accessible dialogs and tooltips.
* Design: light theme by default (dark toggle), flat surfaces, no gradients or glow, one teal accent,
  status colours only for status and always with an icon and label, chart colours validated for
  colour-vision deficiency.
* Pages: Overview, Data sources, Pipelines (+ detail), Data map, Incidents (+ workbench), AI Investigator,
  AI Governance, Chaos Lab, How it works, Settings, plus a guided demo and a Ctrl+K command palette.

---

## 15. Testing, evaluation, benchmarks

**Tests (119 backend + 3 browser):**
* **Unit:** generator, contracts, checks, lineage, redaction and injection guards, policy, fingerprints, volume statistics.
* **Integration:** real SQLite, Parquet and DuckDB; only the Ollama network calls are simulated. Covers every
  remediation template, rollback, idempotency, the AI gateway end to end, partial exports, waivers.
* **End to end:** a 12-step recovery over HTTP.
* **Browser:** the demo flow, the guided demo, and the governance page, clicking the real UI.

**Evaluation** (`python -m orbit.evaluate` → `docs/evaluation.md`): 19 labelled scenarios run through
the real pipeline. Results: 19/19 categories, 18/18 grounded diagnoses, 18/18 safety decisions,
14/14 verified recoveries; with the live model, 6/6 model diagnoses grounded. Plus gateway metrics
(95% redaction precision and recall, 16/16 injections caught, 0/1,252 false flags, 18/18 reproducible).

**Benchmarks** (`python -m orbit.bench` → `docs/benchmarks.md`), on a 16-core laptop:
| Orders in batch | All 14 audit checks |
|---:|---:|
| 10,000 | about 164 ms |
| 100,000 | about 343 ms |
| 1,000,000 | about 660 ms (about 1.5 million rows per second) |

Nothing in the evaluation or benchmark reports is typed by hand.

---

## 16. Engineering decisions and trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| DuckDB + Parquet in one process, not Spark | fast enough (1M rows < 1 s), zero infrastructure | single machine; scale-out needs a different engine |
| Write-audit-publish, not validate-after-load | bad data never becomes visible | a whole batch waits for checks |
| Contracts generate checks (no Great Expectations / Pandera) | one YAML file drives checks, quarantine and fix safety | fewer built-in check types |
| Hold the whole batch, fix rows only with approval | publishing "the good 90%" silently changes totals | slower to show partial data |
| One execution per plan in the database | idempotency survives crashes and double clicks | a failed run needs a new plan |
| Hash pinning between validation and execution | you execute exactly what was validated | any input change forces re-validation |
| LLM explains, never acts | safe even with a weak model | AI cannot automate fixes |
| Deterministic AI gateway | reproducible, auditable, cheap | regex redaction is pattern-based, not an NER model |
| Volume: median/MAD + 20% floor on new keys | robust to outliers, no double incidents | no seasonality yet |
| SQLite (WAL) default | zero setup; Postgres-ready schema | not for high write concurrency |
| SSE instead of WebSockets | one-way updates are all we need; simpler | no client-to-server streaming |
| Business-date time axis | charts follow data days, not wall clock | needs a simulated clock |

---

## 17. Bugs found and fixed (good interview stories)

Each was found by the evaluation harness or a test, not by luck:
1. **Lost days re-alerted forever.** A permanently missing day kept reopening incidents every
   cycle. Fixed with audited freshness waivers.
2. **Decimal digits looked like a card number.** `0.0196078431372549` passes the Luhn checksum, so
   redaction removed a check ratio. Now digits that belong to a decimal number are ignored.
3. **Replay ignored a human sign-off.** Replay verification rebuilt the delivered dates without
   waivers and rolled back a correct fix. Ingestion and verification now share one function.
4. **One fault, two incidents.** The first volume check counted re-sent rows as extra volume.
   Now it counts only new keys.
5. **Flaky browser test.** A click before the page finished loading ran the wrong scenario. The
   test now waits until its selection is really applied.
6. **Wrong label.** Docs said "13 checks" since the first commit; the code runs 14. Corrected.

---

## 18. Scaling to production

* **Storage:** Parquet on S3/GCS/Azure instead of local disk; Postgres instead of SQLite.
* **Compute:** checks in workers behind a queue (one batch per task); DuckDB still works per batch,
  or swap to Spark/Trino for very large batches.
* **Orchestration:** Airflow or Dagster land files and trigger an ORBIT cycle; OpenLineage or dbt
  provide lineage automatically.
* **Streaming:** Kafka events collected into small time-boxed batches, each checked like a file.
* **AI:** a GPU server for Ollama (seconds instead of minutes), or a hosted model if policy allows
  (the gateway already models residency, cost and budget).
* **People:** single sign-on, role-based approvals (e.g. two approvers for large quarantines), alerting to Slack or PagerDuty.
* **What stays the same:** contracts, write-audit-publish, the lifecycle, the gateway, approvals.

---

## 19. Question bank (with answers)

### Product and motivation
**Q: Explain ORBIT to a non-technical person.**
A: It is a quality inspector for company data. Every delivery is checked before anyone uses it. Bad
deliveries are set aside so reports stay correct, the problem is explained, and a fix is proposed
that a person approves.

**Q: Who would use it?**
A: Data engineers (fix pipelines), analytics engineers (trust the models), and managers (trust the dashboards).

**Q: What makes it different from just writing tests on data?**
A: Tests tell you something failed. ORBIT also stops the bad data from spreading, works out what is
affected, explains why, proposes a safe fix, proves the fix on a copy, and records everything.

### Data engineering
**Q: What is write-audit-publish?**
A: Write the data somewhere private, audit it, and publish only if it passes. Here: landing → raw →
checks → clean. Consumers only read clean.

**Q: How is ingestion idempotent?**
A: Each file's SHA-256 is recorded in the ledger. A file with a known hash is skipped. Writes are
atomic (temp file then rename), and the raw layer is never modified.

**Q: How do you check uniqueness against data that was already published?**
A: The batch is registered in DuckDB next to views over the published partitions (excluding this
batch's own old partition), and the check compares keys across both.

**Q: What happens downstream when a batch is held?**
A: Nothing is published, so the SQL models keep serving the last good data. Lineage marks those
assets "potentially impacted" so people know they are stale.

**Q: Why Parquet?**
A: Columnar, compressed, typed, and readable by every engine (DuckDB, Spark, pandas, warehouses).

**Q: How would you handle late-arriving data?**
A: The freshness check already tracks every expected business date; a late file is ingested when it
lands and clears the freshness failure. Replays use the same path.

**Q: How does the volume check work, and why not a simple threshold?**
A: See section 11. A fixed threshold breaks when normal volume changes; a robust z-score adapts to
each source's own history, and the 20% floor keeps it from alarming on noise.

**Q: How do you avoid alert fatigue?**
A: Fingerprints merge repeats of the same failure into one incident; volume counts only new keys so
one fault opens one incident; human waivers stop known-lost days from re-alerting.

### Backend and system design
**Q: Why FastAPI?**
A: Typed request/response models with Pydantic, automatic OpenAPI docs, and it is fast. The same
Pydantic models validate contracts and AI answers.

**Q: How do you prevent a fix from running twice?**
A: A unique constraint allows one execution per plan, and the Idempotency-Key header makes a retried
request return the stored result.

**Q: How do you make sure you execute what you validated?**
A: Hash pinning: the validated input's hash is stored on the plan and re-checked at approval and
execution. Any change forces re-validation.

**Q: What if verification fails after publishing?**
A: Automatic rollback to the snapshot taken before publishing, the incident moves to FAILED_REMEDIATION,
and everything is in the audit trail.

**Q: Why a state machine for incidents?**
A: So the server, not the UI, decides what can happen next. Invalid moves are rejected, every
transition is audited, and the UI just shows allowed actions.

**Q: How do live updates work?**
A: Server-Sent Events over the audit trail, resumable with Last-Event-ID, capped at 45 seconds per
connection, with polling as a fallback.

**Q: How is concurrency handled?**
A: A single platform lock serialises data-changing operations; reads are not blocked. In production
that becomes per-source locks or a job queue.

### AI engineering
**Q: Which model do you use and why?**
A: Llama 3.1 8B and Llama 3.2 3B via Ollama, running locally: free, private (no data leaves the machine),
and good enough for writing an explanation constrained to a schema.

**Q: Why not always use the AI?**
A: Rules are free, instant, repeatable and explainable. AI adds cost and variance, so it is only asked
when the rules are unsure. In the evaluation it was needed for 6 of 18 incidents.

**Q: How do you stop hallucinations?**
A: Structured output with a JSON schema, then a grounding check: every cited evidence ID and asset
must exist and the category must match the detector. If not, the answer is discarded. Live: 6/6 passed.

**Q: How do you handle prompt injection?**
A: Untrusted data is wrapped in delimiters with spoofed tags stripped, the system prompt says never
to follow instructions inside, the gateway scans for injection patterns and sends suspicious cases to
rules only, and the model has no tools: it cannot change anything even if fooled.

**Q: How do you protect sensitive data?**
A: PII masked at evidence collection, then redaction in the gateway before the prompt exists; credentials
block the call; only local models allowed.

**Q: How is it reproducible?**
A: Temperature 0, fixed seed, and a fingerprint cache: the same request returns the stored answer.
The gateway itself has no AI, so decisions repeat exactly.

**Q: How do you control cost?**
A: The need gate skips most calls, routing picks the cheapest capable model, a per-call and daily
token budget, and the cache makes repeats free. Every decision records cost and the cloud equivalent.

**Q: How did you evaluate the AI?**
A: Labelled scenarios through the real pipeline, measuring grounding, decisions and recoveries, plus a
labelled corpus for redaction and injection and a reproducibility check.

**Q: What are the AI's weaknesses here?**
A: It is slow on CPU (about 3 minutes), confidence is not calibrated, and redaction is pattern-based.

### Frontend
**Q: How does the UI stay in sync with the server?**
A: TanStack Query caches API calls and refetches; SSE events trigger refreshes; actions are driven by the server's allowed_actions.

**Q: How did you make it understandable?**
A: Plain-language verdicts, one next action, the four-question view for AI, engineer metrics collapsed,
and every status colour paired with an icon and label.

### Process and judgement
**Q: What was the hardest part?**
A: Making it safe rather than just automated: knowing when not to fix (manual review), hash pinning,
idempotency and rollback, and making the AI controllable.

**Q: What would you do next?**
A: Day-of-week seasonality for volume, cloud storage and orchestrator connectors, Postgres, GPU
inference, and role-based approvals.

**Q: How did you know it actually works?**
A: An evaluation harness on labelled failures, end-to-end tests, browser tests and benchmarks, all
generated by scripts. The harness found real bugs, which are documented with their fixes.

---

## 20. Glossary

* **Batch / delivery:** one file of data for one source and one business date.
* **Contract:** a YAML file describing a dataset's columns, key and rules.
* **Landing / raw / clean:** as delivered / immutable copy / checked and published.
* **Held:** a batch that failed a blocking check and was not published.
* **Quarantine:** rows removed by a fix, kept for inspection.
* **Lineage:** which tables feed which.
* **Incident:** a recorded problem with evidence, severity and a lifecycle.
* **Grounding:** checking that an AI answer only cites evidence that exists.
* **Fingerprint:** a hash identifying a request or a failure, used to detect repeats.
* **Idempotent:** doing it twice has the same effect as doing it once.
* **MAD:** median absolute deviation, a robust measure of spread.
* **Residency:** where data and computation are allowed to be (here: only this computer).
* **SSE:** Server-Sent Events, a one-way live stream from server to browser.
