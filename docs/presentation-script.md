# ORBIT: presentation script and technology guide

Everything you need to present ORBIT (for deeper follow-up questions, see [study-guide.md](study-guide.md)): what to say, what to click,
every technology used, which AI model runs and why, and how real data pipelines plug in.

---

## 1. The 30-second version

> "ORBIT watches a company's data pipelines. Every day, data arrives from systems like the online
> shop and the payment processor. ORBIT checks each delivery before anyone can use it. If something
> is wrong, it holds the bad data back so the dashboards keep showing the last good numbers, opens
> an incident with the evidence, explains the cause, and proposes a fix that it tests on a copy.
> Nothing changes until a person approves. AI is used only when it is actually needed, it runs on
> this computer, and every AI decision is recorded and repeatable."

If you only remember three phrases: **hold bad data back**, **explain with evidence**, **fix only with approval**.

---

## 2. The problem it solves (say this first)

* Companies make decisions from dashboards: revenue per day, orders, stock.
* Those dashboards are fed by pipelines that copy and combine data from other systems every day.
* Deliveries break all the time: a column changes type, rows arrive twice, values go missing,
  half a day's file never arrives.
* Usually nobody notices until a manager asks why revenue dropped 40% overnight. By then the
  wrong numbers have been in meetings for a week.
* ORBIT stops bad data at the door and makes fixing it safe, fast and auditable.

---

## 3. Live demo script (about 6 minutes)

### Before the demo (do this 10 minutes early, on your laptop)

Open PowerShell in the `Orbit` folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo.ps1 -Reset -PrepareAi
```

That one command:
1. starts the local AI server (Ollama) if it isn't running;
2. starts the API and the console in two minimized windows and waits until both are healthy;
3. `-Reset`: restores a clean sandbox (removes old demo incidents);
4. warms up the AI model so it is already in memory;
5. `-PrepareAi`: creates one "broken references" problem and lets the real model diagnose it
   (about 3 minutes; it prints the incident ID, e.g. INC-0003). **Note that ID** for Step 4;
6. opens http://localhost:3000.

On later runs the same day, just `scripts\demo.ps1` (no flags) starts everything without
resetting. To stop ORBIT, close the two "ORBIT API" and "ORBIT console" windows.

Checklist: laptop plugged in (the model is heavy on battery), Wi-Fi not needed (everything is
local), browser zoom at 100%, light theme. Open the **Overview**.

### Step 1. Overview (45 seconds)
**Click:** nothing yet.
**Say:**
> "This is the first screen. It tells you in one sentence whether your data can be trusted:
> 'Your data is healthy'. The strip underneath follows the data from source systems through to
> dashboards. On the right, every dot is one data table, coloured by health.
> Below is how ORBIT works in four steps: check every delivery, hold bad data back, explain the
> cause, fix it with approval. Each step has a live count from the database."

### Step 2. The guided demo (2 to 3 minutes, you set the pace)
**Click:** "Watch a recovery (step by step)". Each step runs in about a second, then **waits for
you**. Click **Next** (or press the right arrow key, or your presentation clicker) when you have
finished explaining. The panel at the bottom always says what just happened.

| Step on screen | Say | Then |
|---|---|---|
| 1. Inject a fault (Chaos Lab) | "This isn't a recording, it's driving the real system. I just broke today's orders file on purpose: the shop's export sent some orders twice." | Next |
| 2. Detect & open an incident | "ORBIT caught it instantly, held the whole file back so the dashboards keep yesterday's correct numbers, and opened an incident with a severity." | Next |
| 3. Trace downstream impact (Data map) | "It works out which tables and dashboards would have shown wrong numbers, all the way to the executive dashboard. The sources upstream stay healthy." | Next |
| 4. Investigate with evidence | "Now it diagnoses the cause. Every claim points to a piece of evidence. Here the rules were confident, so no AI was needed." | Next |
| 5. Validate the fix in isolation | "It tests the fix on a copy: 13 of 14 checks before, 14 of 14 after, and every row accounted for. Nothing silently disappears." | Next |
| 6. Human approval | "And here it stops. ORBIT never fixes anything on its own. Only a person can approve." | Click **Approve & execute** (no keyboard shortcut, on purpose) |
| 7. Execute, verify, resolve | "It applied the fix, rebuilt the dashboards and re-checked everything. If the re-check had failed, it would have undone itself." | Next |
| 8. Recovered | "Back to green, and every step is in the audit trail." | |

To run it again, click **Run again** in the panel (it starts a fresh run immediately). **Stop**
ends it at any point; whatever happened so far is kept.

### Step 3. The incident page (1 minute)
**Click:** the incident link (or Incidents, then the newest one).
**Say:**
> "Everything about this problem is on one page: the lifecycle at the top, the diagnosis, and
> the evidence. Notice the diagnosis cites evidence by ID, EV-01, EV-03. Click one and it
> scrolls to the proof. The AI part says 'Rules-based' and explains why no AI model was used.
> It never pretends."

### Step 4. AI Governance (1 minute 30)
**Demo tip:** a live AI call takes about 3 minutes on this laptop's CPU, so don't trigger one live.
Click the row prepared by `-PrepareAi` (it says "AI model" under "Answered by"), then pick that
same incident in **Try it**: it says AI would be used and replays the saved answer instantly
(about 0.3 seconds). That shows both the real model and the reproducibility.

**Click:** AI Governance.
**Say:**
> "This is the part I am most proud of. AI is never trusted by default. Before any AI model
> sees data, ORBIT asks four questions, in order:
> 1. Is AI needed? If the rule engine is already confident, AI is skipped. No cost, no risk.
> 2. Is the data safe to send? Emails, phone numbers and card numbers are removed. Passwords
>    or text that tries to trick the AI block the request.
> 3. Is it allowed and affordable? Only models running on this computer are allowed, within a
>    daily budget, and the cheapest model that can do the job is chosen.
> 4. Can we trust the answer? The same question always gets the same answer, and an answer
>    citing evidence that doesn't exist is thrown away.
> Every decision is in this log with a one-line reason. 'Spent on AI: $0.00'. And 'Try it'
> shows what would happen for any problem, without sending anything anywhere.
> This one here was answered by the real model, llama3.1:8b, running on this laptop:
> it cited five pieces of evidence, passed the check, and cost nothing."

### Step 5. Data sources (45 seconds)
**Click:** Data sources.
**Say:**
> "Here is where the data comes from. In this sandbox the five source systems are simulated by
> a seeded generator, so the demo is repeatable. But they enter ORBIT exactly the way a real
> system would: one file per delivery into a landing folder, checked against a contract.
> Connecting a real pipeline is three steps, shown here. Cloud storage, Airflow and Kafka
> connectors are on the roadmap and are labelled as not built."

### Step 6. Chaos Lab, the statistical check (optional, 1 minute)
**Click:** Chaos Lab, choose **Partial export**, Medium, **Run simulation**, then **Investigate**.
**Say:**
> "This one is subtle. The export timed out and only 40% of today's orders arrived. Every row
> that did arrive is perfectly valid, so normal checks pass. ORBIT catches it statistically:
> it compares today against the last 14 days. Open the incident and the chart shows 14 normal
> days and today far below the expected band. The fix is to re-fetch the complete file from the
> source system, which is tested before it is published."

---

## 4. Page by page (for questions)

| Page | What it shows | One line to say |
|---|---|---|
| Overview | Health verdict, the four steps, recent problems, what just happened | "Is my data OK, and what do I do next?" |
| Data sources | The five source systems, how data enters, how to connect a real one | "Where the data comes from and how a real pipeline plugs in." |
| Pipelines | Every ingestion and transformation job, its last run and history | "The jobs that move the data, and how reliable they are." |
| Data map | The graph of every table, from source to dashboard | "If this table breaks, these dashboards are affected." |
| Incidents | Every problem, with a summary strip (open, resolved, time to fix) | "The to-do list, with how fast we fix things." |
| Incident page | Lifecycle, diagnosis, evidence, fix, audit timeline | "Everything about one problem, with proof." |
| AI Investigator | How a diagnosis is made, and each incident's diagnosis | "Why did it break?" |
| AI Governance | The four questions, the decision log, the rules, try-it | "When AI is allowed to run, and the record of every decision." |
| Chaos Lab | Break the data on purpose, six ways, three strengths each | "Proof that it works: break it and watch it recover." |
| How it works | Interactive architecture diagram | "The system behind the dashboard." |
| Settings | Server status, data profile, data contracts | "Configuration, read-only." |

---

## 5. How it works, explained simply

ORBIT has two halves.

**The data plane** moves and checks data:
1. A source system delivers a file into the **landing zone**.
2. The file is copied, unchanged, to the **raw layer** (we never edit what arrived).
3. **Contract checks** run on it: the right columns and types, no duplicate keys, no missing
   required values, allowed values only, numbers in range, references to real customers and
   products, delivered on time, and the right amount of data.
4. If every blocking check passes, the data is **published** to the clean layer. If any fails,
   the whole delivery is **held**, and yesterday's good data keeps serving the dashboards.
5. SQL jobs rebuild the **reports and dashboards** from clean data only.

**The control plane** reacts when something fails:
1. An **incident** is opened with a severity and the evidence (which check, sample rows, logs).
2. The **data map** works out which dashboards would have been affected.
3. The **investigator** writes a diagnosis. Rules always run; AI only through the gateway.
4. A **fix** is chosen from a fixed list of safe templates (remove duplicates, quarantine bad
   rows, safe type fix, re-fetch the file). It is tested on a copy, with every row accounted for.
5. A **person approves**. Only then is it applied, re-checked, and rolled back if the re-check fails.
6. Every step goes into an **append-only audit trail**.

---

## 6. How external data pipelines merge in

**What works today:** any system that can write a Parquet file can feed ORBIT.
1. Write a **contract** for the new data (`pipelines/contracts/<name>.yaml`): columns, types,
   key, and rules. Register the name with one line in `services/contracts.py` and one in
   `services/catalog.py`.
2. Drop one file per day into `data/workspaces/sandbox/landing/<name>/<name>__YYYY-MM-DD.parquet`.
   Spark, pandas, dbt exports, a database dump job: anything that writes Parquet works.
3. On the next cycle ORBIT checks it and gives it the same holding, incidents, investigation
   and approved fixes as the built-in sources. Sending the same file twice is ignored, because
   every file is fingerprinted (SHA-256).

**What a production setup would add (roadmap, not built):**
* Watch a cloud bucket (S3, GCS, Azure) instead of a local folder.
* Let Airflow or Dagster trigger an ORBIT check right after they land a file.
* Import lineage automatically from dbt or OpenLineage instead of declaring it.
* Turn Kafka streams into small time-boxed batches and check each one.
* Postgres instead of SQLite, object storage instead of local files, workers behind a queue,
  single sign-on for approvals.

**Why the file-plus-contract design:** every connector ends in the same place, so the checks,
incidents and fixes never need to change when a new source is added.

---

## 7. The AI: which model, where, and why

| Question | Answer |
|---|---|
| Which model? | Open-weight **Llama** models served by **Ollama**: `llama3.2:3b` (small) and `llama3.1:8b` (standard). |
| Where does it run? | **On this computer.** No paid API, no data leaves the machine. A cloud model is listed only as a price reference and is **blocked** by the rules. |
| Which one is picked? | The cheapest allowed model that is strong enough. Critical and high-severity problems need the standard model; others can use the small one. If the small one is not installed, it falls through to the next. |
| Settings? | Temperature 0 and a fixed seed, so the same question gives the same answer. The answer must match a strict JSON shape. |
| What does AI do? | It only **writes an explanation**. It cannot change data, pick a fix or approve anything. |
| When is it used? | Only when the rule engine is not already confident. Most of the time the rules are confident, so AI is skipped. |
| Is a model installed here? | **Yes.** Ollama 0.40 with `llama3.1:8b` and `llama3.2:3b`, running on this laptop's CPU. The first real call (INC-0019, broken references) took about 3 minutes, produced a diagnosis citing 5 real evidence items, passed the grounding check, cost $0.00, and would have cost about $0.014 on a paid cloud model. Asking the same question again was answered from the cache in 0.4 seconds. |
| How do I set it up on another machine? | Install Ollama (`winget install Ollama.Ollama` on Windows), run `ollama pull llama3.1:8b` and `ollama pull llama3.2:3b`, and restart the API. On a CPU-only machine set `ORBIT_OLLAMA_TIMEOUT_S=300` in `.env`. |
| How is it controlled? | The **AI gateway** (`apps/api/orbit/services/ai_gateway/`) and its rules file `pipelines/ai/policy.yaml`. See the four questions above. |
| How do we know it works? | `python -m orbit.evaluate`, run with the live model: llama3.1:8b was called for 6 of 18 incidents and all 6 answers passed the grounding check. It also measures the gateway: 95% redaction precision and recall, 16 of 16 injection attempts caught, 0 false alarms across 1,252 real log lines, 18 of 18 decisions identical when repeated. |

**The line to remember:** "The cheapest and safest AI call is the one you never make, so the
first question is whether AI is needed at all."

---

## 8. Every technology, and why

### Backend (Python 3.13)
| Technology | Version | What it does in ORBIT | Why this one |
|---|---|---|---|
| FastAPI | 0.162 | The REST API (32 endpoints) and live event stream | Fast, typed, auto-generates API docs at `/docs` |
| Uvicorn | 0.54 | Runs the API server | Standard server for FastAPI |
| Pydantic | 2.14 | Validates every request, response, contract and AI answer | One typed definition used everywhere |
| SQLAlchemy | 2.1 | Talks to the database (incidents, runs, audit trail, AI decisions) | Mature, works with SQLite now and Postgres later |
| Alembic | 1.20 | Database migrations (4 versions so far) | Schema changes are versioned and repeatable |
| SQLite (WAL mode) | built in | Stores operational records | Zero setup for a single machine; Postgres-ready |
| DuckDB | 2.0 | Runs the data checks and SQL jobs on Parquet files | Very fast analytics in-process: 1 million rows checked in under a second |
| PyArrow | 26 | Reads and writes Parquet, holds data in memory | The standard columnar format |
| Parquet (zstd) | - | File format for every data delivery and table | Compressed, typed, used across the industry |
| NumPy | 2.5 | Seeded random numbers for the simulated data | Deterministic and fast |
| Faker | 40 | Realistic fake names and emails for the simulated data | Readable demo data |
| httpx | 0.28 | Calls the local Ollama model | Supports test doubles, so the AI path is testable without a model |
| PyYAML | 6.0 | Reads data contracts and the AI rules file | Humans can read and edit YAML |
| pytest | 9.2 | 119 automated tests (unit, integration, end to end) | Standard Python testing |
| Ruff | 0.17 | Linting | Fast, catches mistakes early |
| uv | - | Installs Python dependencies | Fast and reproducible (lock file) |

### Frontend
| Technology | Version | What it does | Why |
|---|---|---|---|
| Next.js (App Router) | 16.4 | The web console | Modern React framework, easy routing |
| React | 19.3 | UI components | Industry standard |
| TypeScript | 5 | Types for all frontend code | Catches errors before running |
| Tailwind CSS | 4.3 | Styling, with design tokens for both themes | Consistent spacing and colour, fast to change |
| TanStack Query | 5 | Fetches and caches data from the API | Loading, errors and refreshes handled for free |
| React Flow (@xyflow/react) | 12 | The interactive data map | Built for node-and-edge graphs |
| Recharts | 3 | Charts | Simple, composable React charts |
| Radix UI | 1.x | Accessible dialogs, tooltips and menus | Keyboard and screen-reader friendly |
| cmdk | 1.1 | The Ctrl+K command palette | Fast search across pages, incidents, tables |
| Motion | 14 | Small animations (count-ups, page entry) | Respects "reduce motion" settings |
| Sonner | 2 | Notifications (toasts) | Lightweight |
| Lucide | 1.7 | Icons | Consistent, open source |
| Server-Sent Events | - | Live updates from the audit trail | Simpler than WebSockets for one-way updates |
| puppeteer-core | 25 | Browser tests that click through the real UI (3 flows) | Proves the screens work end to end |

### AI and operations
| Technology | What it does |
|---|---|
| Ollama | Serves the local Llama models over HTTP |
| Llama 3.2 3B / Llama 3.1 8B | The local models the gateway can route to |
| Docker and Docker Compose | Run the whole stack in containers (Ollama optional) |
| GitHub Actions | Runs tests and builds on every push |

---

## 9. Numbers you can quote

All measured by scripts in the repo, never typed by hand (`docs/benchmarks.md`, `docs/evaluation.md`):

* 19 of 19 labelled failure cases detected correctly, including the healthy control.
* With the real local model switched on: AI was called for only 6 of 18 incidents (the ones the
  rules were unsure about), and 6 of 6 of llama3.1:8b's diagnoses cited only real evidence.
* 18 of 18 correct safety decisions (fix automatically versus send to a human).
* 14 of 14 automatic fixes verified after execution.
* 1,000,000 rows checked against all contract rules in about 0.7 seconds on a laptop.
* AI gateway: 95% redaction precision and recall, 16 of 16 injection attempts caught,
  0 false alarms on 1,252 real log lines, 18 of 18 repeatable decisions.
* 119 backend tests and 3 browser tests, all passing.
* $0.00 spent on AI.

---

## 10. Likely questions and good answers

**"Is any of this fake?"**
The data is simulated by a seeded generator so the demo is repeatable, and the screens say so.
Everything else is real: the checks, the incidents, the fixes, the audit trail and every number
on screen come from the running system.

**"Why not just use AI for everything?"**
Because rules are free, instant, repeatable and explainable. AI adds cost and variability, so it
is used only when the rules are unsure, and even then it can only explain, never act.

**"What stops the AI from leaking customer data?"**
Three things: private values are removed before any prompt is built, credentials block the
request completely, and only models on this computer are allowed.

**"What if the AI makes something up?"**
Every answer must cite evidence IDs that exist for that incident and agree with the detector. If
not, it is thrown away and the rules' diagnosis is used, labelled as such.

**"Why hold the whole delivery instead of publishing the good rows?"**
Publishing "the valid 90%" silently changes the day's revenue. Partial publication only happens
through an approved fix that accounts for every row.

**"When does ORBIT refuse to fix something?"**
When a fix would mean guessing: identifiers in an unknown legacy format, more than half the rows
invalid, duplicate rows that disagree with each other, or data that is gone for good. Those go
to a human.

**"How would this scale in production?"**
Swap SQLite for Postgres and local files for object storage, run checks in workers behind a queue,
connect the orchestrator (Airflow or Dagster), and add single sign-on for approvals. The design
(contracts, hold, approve) stays the same.

**"What was hard?"**
The evaluation harness found real bugs: a decimal number that passed the credit-card checksum,
a replay that ignored a human sign-off on a lost day, and an early volume check that counted
re-sent rows as extra volume. Each one is fixed and has a test.

---

## 11. Honest limitations (say them before you are asked)

* The data is simulated; there is no connection to a real company system.
* The AI model runs on the CPU, so a live AI diagnosis takes about 3 minutes. A GPU would make it seconds; the cache makes repeats instant.
* The gateway's token estimate (characters divided by 4) undercounts real prompts by about 25%; the ledger records the real count after each call.
* Single machine: SQLite and local files, not a distributed setup.
* The volume check has no day-of-week pattern yet.
* Cloud, orchestrator and streaming connectors are designed, not built.
