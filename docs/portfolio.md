# Portfolio & resume material

Everything below is true of this repository and can be demonstrated live. Numbers come from
[benchmarks.md](benchmarks.md) and [evaluation.md](evaluation.md), measured on a 16-core laptop.
Re-run `make bench` and `make eval` before quoting them on different hardware.

## One-line description
**ORBIT**: an AI-assisted data reliability platform that detects data-quality failures with
contract-driven checks, traces their downstream impact through lineage, explains them with
evidence-grounded diagnoses, and recovers through validated, human-approved remediation.

## Short description (portfolio card, ~60 words)
A full-stack data observability prototype built from scratch. Python and FastAPI run a sandboxed
e-commerce platform on DuckDB and Parquet, with write-audit-publish ingestion, YAML data contracts,
lineage-based impact analysis, an incident state machine, an optional local LLM investigator with
grounding checks, and a remediation engine with isolation, approval, verification and rollback.
The Next.js console has an interactive React Flow lineage graph. Tested end to end.

## Resume bullets (pick 3–4)

**Data engineering**
- Built a write-audit-publish ingestion pipeline on **DuckDB + Parquet**. **14 contract checks per batch** are generated from YAML data contracts (schema, uniqueness against published data, not-null, accepted values, ranges, foreign keys, freshness) and audit **1M rows in ~0.7 s** on a laptop.
- Designed idempotent, atomic batch processing (a SHA-256 ingestion ledger, temp-file + rename writes, an immutable raw layer) so failing batches are held instead of published, with **no silent data loss** enforced by row-level accounting.
- Added **statistical volume-anomaly detection** for the failure contract checks can't see, a partial export where every row is valid: a robust z-score (median/MAD) over each source's own published history, gated by a practical-significance floor and computed on *new* distinct keys so one fault never raises two incidents. It is evaluated on labelled cases with **zero false alarms** across all other scenarios, and partial exports are recovered by replaying the archived complete export through the normal gate.
- Implemented lineage-based impact propagation over a 23-asset dependency graph, distinguishing *directly failed* from *potentially impacted* assets with shortest-path explanations.

**AI engineering**
- Built an evidence-grounded incident investigator: deterministic diagnostic rules plus an optional **local LLM (Ollama)** with JSON-schema-constrained output. Responses citing non-existent evidence or assets are rejected, and untrusted dataset text is delimited and sanitised. A prompt-injection probe is part of the evaluation.
- Designed a **deterministic AI gateway** that every model call must pass: a versioned, SHA-256-stamped YAML policy decides *whether* a model runs at all (skipped when rules are already confident), redacts PII and denies credentials, screens untrusted evidence for prompt injection, enforces local-only residency and token budgets, routes to the cheapest local model that fits, and replays identical requests from a fingerprint cache, so results are reproducible and cost $0. Every verdict lands in an auditable decision ledger.
- Ran the evaluation against a real local model (**llama3.1:8b via Ollama**): the gateway called it for only 6 of 18 incidents, **6 of 6** diagnoses were grounded in real evidence, at **$0** (about $0.014 per call at cloud prices), with identical repeats served from a fingerprint cache in 0.4 s instead of ~3 min.
- Measured the gateway instead of asserting it: **95% redaction precision/recall** on a labelled corpus with hard negatives, **16/16** injection strings caught with **0 false flags across 1,113 real log lines**, and **100% reproducible** decisions. The harness caught a real false positive (a float's digits passing the Luhn check) before it shipped.
- Created a labelled evaluation harness (19 failure cases) measuring category accuracy, citation grounding, safety decisions and verified recovery. It surfaced an alert-fatigue defect (lost days re-alerting forever), which I fixed with audited freshness waivers.

**Backend / platform**
- Designed a **server-enforced incident lifecycle** (10 states) and a remediation engine with isolated validation, human approval, hash-pinned inputs, database-enforced idempotency, post-execution verification and automatic rollback.
- Shipped a FastAPI service (32 endpoints, Pydantic models, a consistent error envelope, pagination, SSE live updates, read-only showcase mode) over a 19-table **SQLAlchemy/Alembic** schema, covered by **119 automated tests** including a 12-step end-to-end recovery test, plus a browser test of the full UI flow.

**Frontend / product**
- Built a dark-first operations console in **Next.js, TypeScript, Tailwind, TanStack Query, React Flow and Recharts**: KPI dashboard, interactive lineage explorer, incident workbench with cited evidence and before/after validation, and a fault-injection lab. Chart colours were validated for colour-vision deficiency and contrast.
- Designed a **one-click guided demo** that drives the real API through failure → detection → impact → diagnosis → isolated validation, then **stops for human approval** before executing and verifying a fix (~25 s end to end, covered by a browser E2E test).

## Talking points for interviews
* **Why does the guided demo stop?** Because approval is the platform's core safety property. Even a demo can't execute a fix without a human, and the autopilot uses exactly the same endpoints and gates as the buttons.
* **Why hold the whole batch?** Publishing "the valid 90%" silently changes a day's revenue. Partial publication only happens through an approved remediation that accounts for every row.
* **When does ORBIT *not* auto-fix?** Non-castable schema drift (legacy IDs), unrecoverable missing data, more than 50% invalid rows, or conflicting duplicate payloads. Knowing when not to automate is the core design principle.
* **How is the LLM kept safe?** It can only produce text, the text must cite real evidence, and actions come from a deterministic allow-list behind human approval.
* **How do you govern the AI without trusting it?** A gateway made of plain code and a versioned policy decides whether a model is called, which one, where it runs and what data it may see. It records every verdict, and an identical request returns an identical answer from the cache. The cheapest, safest call is the one you never make, so the need gate comes first.
* **What would change for production?** Object storage, Postgres, workers behind a queue, an orchestrator adapter (Airflow/Dagster/OpenLineage), and SSO-backed approvals. See [deployment.md](deployment.md#scaling-path).

## Verified technology list
Python 3.12+/3.13 · FastAPI · Pydantic v2 · SQLAlchemy 2 · Alembic · SQLite (WAL) · DuckDB · PyArrow ·
Parquet (zstd) · NumPy · Faker · httpx · Ollama HTTP API (optional) · pytest · ruff · Next.js 16 (App Router) ·
React 19 · TypeScript · Tailwind CSS v4 · TanStack Query · React Flow (@xyflow/react) · Recharts · Radix UI ·
cmdk · Motion · Server-Sent Events · Docker / Docker Compose · GitHub Actions · puppeteer-core (browser E2E).

Not used (deliberately, see [engineering-decisions.md](engineering-decisions.md)): Kafka, Spark,
Airflow, Kubernetes, dbt, Pandera.
