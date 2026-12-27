<div align="center">

# ORBIT

### Intelligent data reliability. From detection to recovery.

ORBIT watches a data platform for bad data, traces how far the damage could spread, explains the
cause using evidence, and walks a human through a validated, reversible fix.

`Python 3.12+` · `FastAPI` · `DuckDB` · `Parquet/Arrow` · `SQLAlchemy + Alembic` · `Ollama (optional)` · `Next.js 16` · `React Flow` · `Recharts`

</div>

![Mission Control](docs/screenshots/mission-control.png)

---

> **Preparing for questions?** [docs/study-guide.md](docs/study-guide.md) covers the architecture, every dataset and table, how each part works, and a question bank with answers.
>
> **Presenting ORBIT?** Read [docs/presentation-script.md](docs/presentation-script.md): a click-by-click demo script, every technology and why, which AI model runs, how external pipelines plug in, and likely questions with answers.

## What it does

ORBIT runs a small, fictional e-commerce data platform (*Lumen Commerce*) inside a sandbox: five
upstream sources, write-audit-publish ingestion, four DuckDB SQL models, and 23 lineage-tracked assets.

The demo is one continuous loop, and **every step runs on real backend code**:

1. **Inject** a controlled failure in the Chaos Lab, such as duplicate orders, schema drift or a missing batch.
2. **Detect.** The batch lands, all of its contract checks run in DuckDB, and the batch is *held* (never published). The pipeline run is marked FAILED and an incident is saved with its evidence.
3. **Trace impact.** A lineage graph traversal marks downstream assets as *potentially impacted*. That is a risk signal, not a claim of corruption.
4. **Investigate.** The investigator gathers evidence, applies deterministic rules, and optionally asks a local LLM. Any answer citing evidence that doesn't exist is rejected.
5. **Remediate.** An allow-listed fix runs on an isolated copy, all checks re-run, and the row counts must balance. A human approves; ORBIT publishes, rebuilds downstream models and re-verifies. If anything fails, it rolls back.
6. **Audit.** Every transition is recorded with who or what performed it.

There is no fake state. A button that says "Validate" runs validation, and the dashboard numbers are
SQL aggregates over saved runs, check results and incidents.

**Orbit map.** Mission Control opens on a live orbital view of the platform: each of the 23 assets
circles the core on the ring of its layer, coloured by its computed health, so a failure and its
downstream blast radius are visible at a glance.

**Guided demo.** Click **Watch a recovery** on Mission Control and ORBIT drives that whole loop
itself through the real API: it switches pages and narrates each step, then **stops and waits for
you to approve** the fix, because nothing executes without a human. The full run takes about 25 seconds.

| | |
|---|---|
| ![Lineage](docs/screenshots/lineage.png) | ![Incident workbench](docs/screenshots/incident-workbench.png) |
| **Lineage Explorer**: a failure in `orders_raw` propagates as risk down to `executive_dashboard`; the inventory branch stays healthy. | **Incident workbench**: lifecycle, cited evidence, before/after validation, row accounting, audit trail. |
| ![Chaos Lab](docs/screenshots/chaos-lab.png) | ![AI Investigator](docs/screenshots/ai-investigator.png) |
| **Chaos Lab**: seven seeded scenarios × three intensities, with live progress from the audit stream. | **AI Investigator**: labelled *rules-based* when no LLM is available. Provenance is never faked. |
| ![Guided demo](docs/screenshots/guided-demo.png) | ![Architecture](docs/screenshots/architecture.png) |
| **Guided demo**: real API calls with live narration; it pauses for human approval before anything executes. | **Architecture page**: an interactive system diagram; each component lists its guarantees and source files. |
| ![AI Governance](docs/screenshots/ai-governance.png) | |
| **AI Governance**: the deterministic gate chain every model call passes, the decision ledger with per-step traces, the policy, the model registry and a side-effect-free dry run. | |

---

## Quick start

### Run it in your browser (no install)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/arshia-shaik/orbit?quickstart=1)

Click the button: GitHub builds a cloud machine, installs everything, generates the data and starts
both servers (first start takes a few minutes). The console opens on the forwarded port 3000, which
also proxies the API, so nothing else needs configuring. The AI model is off in Codespaces, so the
rules answer every diagnosis and the screens say so; see "Enable the local LLM" to turn it on.

### Run it on your machine

**Windows, one command** (starts the AI server, API and console, then opens the browser; add
`-Reset -PrepareAi` before a demo, see [docs/presentation-script.md](docs/presentation-script.md)):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo.ps1
```

**Any OS, step by step:**

**Prerequisites:** [uv](https://docs.astral.sh/uv/) and [pnpm](https://pnpm.io/) with Node 20+.
Ollama is optional; ORBIT runs fully offline without it.

```bash
git clone https://github.com/arshia-shaik/orbit.git && cd orbit
make install          # uv sync + pnpm install
make reset            # build the baseline, migrate, replay 14 healthy days (~15 s)
make dev              # API on :8000 and console on :3000
```

Open **http://localhost:3000**. The API docs are at **http://localhost:8000/docs**.

<details>
<summary>Without <code>make</code> (e.g. plain Windows PowerShell)</summary>

```powershell
cd apps/api;  uv sync;  uv run python -m orbit.cli reset
uv run uvicorn orbit.main:app --port 8000 --reload --reload-dir orbit     # terminal 1
cd apps/web;  pnpm install;  pnpm dev                                      # terminal 2
```
</details>

<details>
<summary>Docker (Mode A, full stack)</summary>

```bash
docker compose up --build              # → http://localhost:3000
docker compose --profile llm up        # also runs Ollama in a container (set ORBIT_OLLAMA_URL=http://ollama:11434)
```
The API container runs `orbit.cli ensure` on start: it migrates, and bootstraps the sandbox only on first boot.
</details>

<details>
<summary>Enable the local LLM (optional)</summary>

```bash
# install Ollama (Windows: winget install Ollama.Ollama, macOS/Linux: https://ollama.com/download)
ollama pull llama3.1:8b      # standard tier (critical and high-severity incidents)
ollama pull llama3.2:3b      # small tier
```
ORBIT detects it automatically; the AI gateway (`pipelines/ai/policy.yaml`) decides when to use it.
On a CPU-only machine a diagnosis takes a few minutes, so set `ORBIT_OLLAMA_TIMEOUT_S=300` in `.env`.
Diagnoses that pass validation are labelled `LLM · <model>`.
</details>

---

## Two-minute demo

See [docs/demo-script.md](docs/demo-script.md) for the full talk track. In short:

**Short on time?** Click **Watch a recovery** on Mission Control: the guided demo runs steps 2–6 for
you against the live API and pauses for your approval.

1. **Mission Control.** Real KPIs from 14 replayed days, zero incidents, and a stage-by-stage health map of all 23 assets.
2. **Chaos Lab → Duplicate orders → Run.** Watch the stages tick through. Incident detected in under a second.
3. **Lineage.** Click *Trace failure* to see the blast radius, with hop distances, ending at `executive_dashboard`.
4. **Incident → Investigate.** A cited diagnosis; click `EV-01` to jump to that evidence.
5. **Validate in isolation.** 13/14 → 14/14 checks pass, and the books balance: input = published + quarantined + collapsed.
6. **Approve → Execute & verify.** Downstream models rebuild, the partition is re-audited from disk, and the incident is **Resolved**.
7. **Contrast:** run *Schema drift (medium)*. ORBIT refuses to guess at legacy IDs and routes it to **manual review**.

---

## Architecture

```mermaid
flowchart LR
  subgraph Sandbox data plane
    L[landing/] -->|copy, atomic| R[raw/<br/>immutable]
    R -->|contract checks<br/>DuckDB| G{blocking<br/>failure?}
    G -- no --> C[clean/<br/>published partitions]
    G -- yes --> H[HELD in raw<br/>+ incident]
    C --> T[DuckDB SQL models<br/>curated/*.parquet]
  end
  subgraph Control plane - FastAPI
    O[Orchestrator] --> L
    D[Detector] --> I[(SQLite / Postgres<br/>runs · checks · incidents · audit)]
    INV[Investigator<br/>rules → Ollama → grounding] --> I
    REM[Remediation engine<br/>isolate → validate → approve → execute → verify] --> C
    CH[Chaos Lab] --> L
  end
  UI[Next.js console] <-->|REST + SSE| Control
```

* **Write-audit-publish ingestion.** A batch becomes visible downstream only after every blocking contract check passes. Failing batches are held in `raw/`, so nothing is silently dropped and nothing bad is published.
* **Contracts are the source of truth.** [`pipelines/contracts/*.yaml`](pipelines/contracts) generate the checks, drive schema-drift detection, and define what a "safe" remediation is.
* **Separate data plane and control plane.** Parquet + DuckDB for data; a relational database for operational metadata (17 tables, Alembic-managed).
* **Single writer.** One re-entrant lock serialises everything that writes to the sandbox, which removes a whole class of races.

Full detail: **[architecture](docs/architecture.md)** · **[engineering decisions](docs/engineering-decisions.md)** · **[API](docs/api.md)** · **[design system](docs/design-system.md)** · **[portfolio notes](docs/portfolio.md)**

---

## Fault injection scenarios

Each scenario advances the sandbox's business clock by one day. That day's healthy batches are
generated from `(seed, day)`, exactly one fault is injected with a seeded RNG, and a normal platform
cycle runs. The canonical baseline is hash-verified and never written to.

| Scenario | Fault | Detected by | Safe action |
|---|---|---|---|
| Schema drift | `orders.customer_id` arrives as a string | schema check vs contract | **low:** lossless cast. **medium/high:** legacy IDs, so → **manual review** |
| Duplicate orders | retried rows, conflicting payloads, replays of yesterday | uniqueness (in-batch + vs published) | deterministic dedupe; conflicting keys are quarantined, never guessed |
| Null explosion | `payments.amount` null for 5–45% of rows | not-null (expected vs observed rate) | quarantine (refused above 50% of a batch) |
| Missing batch | the day's orders export never lands | freshness SLA per business date | replay from the upstream archive; if it's lost → manual review + audited waiver |
| Broken foreign keys | orders reference unknown customers | referential integrity vs published master data | quarantine orphans |
| Partial export | 30–85% of the day's orders never sent; **every delivered row is valid** | statistical volume check (robust z over the source's own history + a 20% practical floor) | replay the complete export from the upstream archive; if upstream is truncated too → manual review |
| Healthy batch | none |, | control case: must produce no incident |

---

## AI investigation design

```
evidence ─► deterministic rules ─► delimited context ─► Ollama (JSON-schema, temp 0) ─► schema validation ─► grounding check ─► persisted, labelled
                    │                                                                                         │ fail
                    └──────────────────────────────── rules-based diagnosis (labelled as such) ◄──────────────┘
```

* **Evidence-cited.** Every diagnosis lists evidence IDs (`EV-01`…). The output is **rejected** if it cites an ID or asset that doesn't exist, or disagrees with the detector's category.
* **Untrusted input.** Dataset values and log text are sanitised (PII masked, control characters stripped, length capped) and wrapped in an `<untrusted_evidence>` block. The evaluation includes a prompt-injection probe.
* **Explain, never act.** The model chooses nothing. Remediation templates come from a deterministic allow-list and need human approval.
* **Honest provenance.** With no model available, the UI says *Rules-based (deterministic)* and shows the reason. Confidence is a qualitative label, **not** a calibrated probability.

### AI gateway: deterministic governance around the model

No model decides whether a model is called. Every request passes a policy chain defined in
[`pipelines/ai/policy.yaml`](pipelines/ai/policy.yaml), and every verdict is written to an
append-only `ai_decisions` ledger:

```
enabled ─► need gate ─► injection screen ─► redaction ─► budget ─► routing ─► cache ─► availability ─► call ─► grounding
              │              │                  │           │          │         │
   rules already     suspicious evidence   secret found   over cap   no allowed  same fingerprint
   confident: skip   → rules only          → deny         → deny     model → deny → replay, no call
```

* **Need gate.** The rule engine always runs first. When it is already highly confident, the model is skipped. It would add cost and variance, not information.
* **Safe by construction.** Emails, phone numbers, Luhn-checked card numbers, IPs and credentials are redacted from the prompt; a credential denies the call outright. Untrusted evidence is screened for injection patterns and, if flagged, routed to rules only.
* **Local by policy.** Residency allows only `local` inference. A hosted model sits in the registry as a price reference and is visibly *blocked*.
* **Cheapest model that fits.** Severity sets a minimum tier, and the router picks the cheapest allowed model whose context window fits. A cheaper model that isn't pulled falls through to the next one.
* **Reproducible.** Temperature 0, a fixed seed, and a SHA-256 fingerprint of policy + model + prompt + sampling. An identical request is replayed from the cache byte-for-byte, even with the model offline.
* **Low cost, measured.** Per-call and daily token budgets. Each decision records tokens, the actual cost ($0 locally) and what a hosted model would have cost at the policy's reference price.
* **Auditable.** The policy file's SHA-256 is stamped on every decision. `POST /api/ai/dry-run` shows what the gateway *would* do for an incident without calling or writing anything.

## Remediation safety model

| Guarantee | How it is enforced |
|---|---|
| Allow-listed actions only | 4 templates: quarantine, deduplicate, safe type cast, batch replay |
| Isolation | the template runs on a copy under `remediation/<plan_id>/`; all contract checks re-run |
| No silent data loss | every input row is counted as kept, quarantined, collapsed or already-published, and the totals must balance |
| Approval gate | server-side state machine; the UI only shows server-computed `allowed_actions` |
| Tamper/staleness guard | the raw batch and candidate SHA-256s are pinned at validation and re-checked on approve and execute |
| Idempotency | one execution per plan (DB unique constraint) and an `Idempotency-Key` header; repeat calls return the original |
| Verification + rollback | the published partition is re-audited from disk and downstream models are rebuilt; any failure restores the backup |
| Originals preserved | `raw/` is immutable; quarantined rows keep a reason code |

---

## Testing

```bash
make test       # 73 backend tests: unit, integration, end-to-end over HTTP
make lint       # ruff + eslint;  make typecheck → tsc
make e2e        # browser tests: the manual UI flow, plus the guided demo; both assert RESOLVED server-side
make eval       # investigator evaluation on 16 labelled cases → docs/evaluation.md
```

The end-to-end test follows the brief's 12 steps over HTTP: reset, healthy baseline, schema drift,
failed run, incident, lineage impact, grounded investigation, manual review for unsafe drift, then a
separate scenario remediated through validate → approve → execute → verify, with a full audit history.

Negative cases are covered too: rejected approval, skipping gates over HTTP (409), unavailable or
hallucinating LLM, repeated execute, tampered candidate, failed verification with rollback,
read-only mode (403), transient exceptions retried as separate runs, and the baseline remaining
byte-identical after chaos.

## Benchmarks & evaluation

Measured by `make bench` on a 16-core laptop. Full table and machine specs: [docs/benchmarks.md](docs/benchmarks.md).

| Orders in batch | All 14 contract checks | Throughput |
|---:|---:|---:|
| 10,000 | 164 ms | 61 k rows/s |
| 100,000 | 343 ms | 291 k rows/s |
| 1,000,000 | 660 ms | 1.5 M rows/s |

Investigator evaluation (19 labelled cases, run with the live local model): **19/19** correct
categories, **18/18** grounded diagnoses, **18/18** correct safety decisions, **14/14** verified
recoveries. The AI gateway called **llama3.1:8b** only for the 6 cases where the rules were unsure,
and **6 of 6** model diagnoses passed the grounding check; the other 12 never needed a model
([docs/evaluation.md](docs/evaluation.md)). The harness found one real defect in the process:
lost days re-alerted forever. It was fixed with audited freshness waivers. Adding partial-export cases
later exposed a second one: replay verification ignored those waivers and rolled back a correct fix.

AI gateway evaluation (same run): redaction **95% precision / 95% recall** on a labelled corpus with
hard negatives, **0** redactions on 135 real evidence items, **16/16** injection strings caught with
**0/1,252** false flags on real log lines, **18/18** identical decisions and fingerprints when
re-evaluated, and **12/18** cases answered without any model call. This harness also found a real
defect: fractional digits of a check ratio (`0.0196078431372549`) pass the Luhn test and were
redacted as a card number. Fixed, with a regression test.

## Deployment

* **Mode A (local, full system):** `make dev` or `docker compose up`. Live ingestion, chaos, investigation and remediation.
* **Mode B (public showcase):** the same API with `ORBIT_READ_ONLY=true` (every mutating endpoint returns 403) over a recorded database, with the static frontend labelled as recorded data.

See [docs/deployment.md](docs/deployment.md).

## Limitations

ORBIT is a credible prototype, **not** a production system:
* Single-writer sandbox on one machine; no distributed execution, multi-tenancy or authentication. Actor attribution comes from a header.
* Batch-oriented (daily partitions). No streaming ingestion and no statistical volume-anomaly detection yet.
* The LLM path is implemented and tested against a mocked Ollama. Real-model quality depends on the model you pull, and the evaluation in this repo ran on the rules engine.
* Severity rules and remediation thresholds are explicit heuristics, not learned or calibrated.

## Roadmap

Volume/distribution anomaly detection · Postgres + object storage (S3/MinIO) for the data plane ·
Airflow/Dagster adapter so ORBIT can monitor real orchestrators · OpenLineage ingestion · Kafka for
streaming sources · RBAC and SSO approvals · LLM evaluation with a pulled model and calibration study.

## Repository layout

```
apps/api/        FastAPI app, data plane, services, Alembic migrations, tests
  orbit/services/  generator · contracts · quality · pipelines · orchestrator · lineage
                   incidents · investigator/ · ai_gateway/ · remediation · simulator · metrics
apps/web/        Next.js console (App Router, TanStack Query, React Flow, Recharts)
pipelines/       contracts/*.yaml (data contracts) · transformations/*.sql (DuckDB models) · ai/policy.yaml
docs/            architecture · api · demo script · decisions · benchmarks · evaluation · deployment
infra/docker/    Dockerfiles;  docker-compose.yml at the root
```
