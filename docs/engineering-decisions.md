# Engineering decisions

Short architecture decision records: the context, the decision, and what it costs.

## D1. No distributed stack in the prototype
**Context.** The brief lists Kafka, Spark, Airflow and Kubernetes as *future* options.
**Decision.** DuckDB over Parquet in one process. DuckDB audits 1M rows across all 14 contract
checks in about 0.7 s on a laptop ([benchmarks.md](benchmarks.md)), far beyond what the demo needs.
**Cost.** One machine, one writer. The services are module-bounded, so ingestion workers, a queue
and object storage can be introduced later without rewriting the domain logic.

## D2. Write-audit-publish instead of validate-after-load
**Decision.** Batches are copied to an immutable `raw/` layer, audited, and published to `clean/`
only if every blocking check passes. Otherwise they are **held**.
**Why.** Bad data never reaches consumers, and there's always an untouched original to remediate
from. Downstream models keep serving the last good data, which is why lineage impact is reported
as *risk*, not failure.
**Cost.** Consumers can be a day stale during an incident; that's visible on the dashboard.

## D3. Contract-driven SQL checks instead of Pandera
**Context.** The brief suggests Pandera.
**Decision.** Checks are generated from YAML contracts and executed as DuckDB SQL predicates.
**Why.** (a) The same predicate defines both "failed" and "quarantined", so they can't diverge.
(b) Uniqueness against *already published* partitions and foreign keys against published master
data are joins, which SQL handles naturally. (c) The checks scale with DuckDB rather than a
DataFrame library.
**Cost.** A small custom engine (~300 lines) instead of a library, covered by unit tests.

## D4. Batch-level hold, row-level remediation
A failed batch is held *as a whole*; partial publication only happens through an approved
remediation that accounts for every row. Auto-publishing "the good 90%" would quietly misreport a
day's revenue. The quarantine template also refuses batches that are more than 50% invalid.

## D5. One execution per plan, enforced by the database
`remediation_executions.plan_id` is `UNIQUE`. A repeated or concurrent execute either finds the
existing row or hits the constraint and returns it. Idempotency doesn't rely on the client
behaving. An optional `Idempotency-Key` adds request-level protection.

## D6. Hash pinning between validation and execution
Validation records the SHA-256 of the raw input and of the candidate. Approve and execute
recompute both and refuse on any mismatch. This closes the time-of-check/time-of-use gap where
someone validates one dataset and executes against another.

## D7. LLM explains, never acts
The model's output is text, validated against a schema and grounded against evidence IDs. Template
selection is deterministic (`remediation.recommend`). If the LLM is down, slow, malformed or
ungrounded, the rules diagnosis is used **and labelled as such**. This keeps the system safe even
with a weak local model, and keeps the evaluation honest.

## D7a. A deterministic gateway decides whether, where and how a model runs
Trusting a model to be safe is not a control. The gateway (`services/ai_gateway/`) is plain code
driven by a versioned YAML policy: it can skip the model when the rules already know the answer,
refuse prompts containing credentials or injection attempts, keep inference local, cap tokens,
choose the cheapest model that fits, and replay identical requests from a content-addressed
cache. Every verdict is persisted, so "why did (or didn't) the AI run here?" always has a recorded,
reproducible answer. Trade-offs: regex redaction is conservative and pattern-based rather than an
NER model (a model judging what to hide from a model would defeat the purpose), and token counts are
estimates until the provider reports real ones.

## D8. "Self-healing" means validated recovery, not autonomy
Every remediation needs a human approval recorded in the audit log. Unsafe cases (non-castable
drift, unrecoverable missing data, >50% invalid rows) go to manual review by design.

## D9. Freshness waivers (found by the evaluation harness)
**Context.** The first evaluation run showed that after a permanently lost day was manually
resolved, *every* later cycle re-opened a MISSING_BATCH incident for the same date.
**Decision.** Manually resolving a missing-batch incident records a `freshness_waivers` row (who,
why, which incident), and freshness treats waived dates as expected. Added as a second Alembic
migration, with a regression test.
**Why it matters.** Alert fatigue is a reliability failure in its own right. The fix keeps an
audit trail rather than silently suppressing the check.

## D10. SQLite (WAL) by default, Postgres-ready
Zero-config local runs. The models use portable types (CHECK-constrained strings, a UTC
type-decorator, JSON only for evidence payloads). Setting `ORBIT_DATABASE_URL` switches engines.
SQLite's single writer matches the platform's single-writer lock.

## D11. Single Python package instead of `services/*` top-level folders
The brief's suggested layout has `services/ingestion`, `services/quality`, and so on at the repo
root. They live under `apps/api/orbit/services/` instead: one importable package, one dependency
lock, no `sys.path` tricks. Contracts and SQL models stay at the repo root (`pipelines/`) because
they're declarative assets, not code.

## D12. Business-date time axis
Simulated days are processed seconds apart. Charts therefore use the logical *business date*,
while detection latency uses wall-clock arrival (file mtime) → incident time. Mixing the two
would produce meaningless charts.

## D13. SSE over WebSockets
Updates are one-way, so server-sent events over the append-only audit log are enough. Clients
resume from `Last-Event-ID`. Streams are capped at 45 s, because an uncapped stream was observed
blocking the server's graceful reload; `EventSource` reconnects transparently. TanStack Query
polling is the fallback.

## D14. Client-rendered console
The UI is an operations console over an external API with live data. Server components would add
caching complexity without benefit, so Next.js Cache Components is turned off and data is fetched
with TanStack Query.

## D15. Validated chart colours
Categorical palettes were checked with a CVD and contrast validator against the actual card
surface in both themes. Status colours are never used as series colours, and always carry an icon
and a label. See [design-system.md](design-system.md).

## D16. Volume anomalies: robust statistics with a practical floor, on new keys
Mean and standard deviation are dragged by the very outliers you want to catch, so the baseline is
median/MAD over the source's own published history. A z-score alone fails on near-constant series
(the synthetic sources' MAD is 0), and on real data it fires on statistically "unusual" but trivial
changes. So an anomaly must be both statistically and practically significant (≥ 20%, per contract).
The count is *new distinct keys*, because duplicates and replays already have their own check.
The evaluation proves the point: no other scenario, including the one that re-sends 150 rows, raises
a second, volume, incident. Trade-off: no day-of-week seasonality yet. That would need per-weekday
baselines and more history than a 14-day sandbox has.

## Bugs found by verification (kept for the record)
* **Replay verification ignored freshness waivers.** A `REPLAY_BATCH` after a human-waived lost day failed
  verification because it rebuilt the set of delivered dates without the waivers, then rolled back a correct fix.
  Found when the evaluation ran partial-export replays after the unrecoverable missing-batch case. Ingestion and
  verification now share `pipelines.arrived_or_waived` (regression test included).
* **Card-number redaction fired on check ratios.** The gateway evaluation scanned real incident evidence
  and found 5 "card numbers". They were the fractional digits of `0.0196078431372549`, which pass the Luhn
  check. The detector now refuses digits that belong to a decimal number. The value is kept in the labelled corpus
  and in a unit test.
* `SUM(boolean)` in SQLAlchemy is typed Boolean, so pass rates collapsed to `1/N`. Found by looking at the UI; fixed with an explicit integer cast, plus a regression test.
* DuckDB 2 refuses new work while a result is open (`fetchone()` without a full fetch). Found when the retry path kicked in; that also proved retries are tracked as separate runs.
* A browser test's assertion matched a static label ("Resolved" in the stepper) and passed too early. It was tightened to check the server-written resolution note and the API state.
