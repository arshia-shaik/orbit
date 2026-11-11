# Interview demo script (≈ 2 minutes)

**Before the call:** run `make reset` and `make dev`, then open http://localhost:3000. Keep this
page on a second screen. If something lags, the Chaos Lab timeline shows exactly which stage it's on.

**Two ways to run it.**
* **Hands-off (best for screen-sharing, ~25 s):** click **Watch a recovery** on Mission Control. The
  guided demo makes the same API calls as the buttons, switches pages and narrates each step, then
  stops at **Human approval**. Say the line under *1:10* while it waits, then click
  **Approve & execute**. Use the talk track below as voice-over.
* **Hands-on (best when they want to drive):** follow the steps below manually.

Either way, finish on the **Architecture** page: click *Contract audit gate* and *AI investigator*
to show where each guarantee lives in the code.

---

### 0:00 · Frame it (Mission Control)
> "ORBIT is a data-reliability platform I built end to end. It runs a small e-commerce data platform
> in a sandbox: five sources, contract-checked ingestion, DuckDB models, 23 assets in lineage.
> Everything on this dashboard is aggregated from persisted runs and check results. Fourteen days of
> history, about a hundred runs, zero incidents."

Point at **Quality pass rate** and **Avg detection latency**: "those are real measurements, not mock numbers."

### 0:15 · Break something (Chaos Lab)
Choose **Duplicate orders → Medium → Run simulation**.
> "This advances the business clock one day, generates that day's batches from a fixed seed, and
> injects one fault: an upstream retry re-sending rows. Then it runs the *normal* pipeline. The lab
> never writes an incident itself."

Watch the stages complete. Note that **Detection complete** fires in well under a second.

### 0:35 · Blast radius (Lineage)
Open **Lineage Explorer** and click **Trace failure from orders_raw**.
> "The batch was held, never published. That's write-audit-publish. Downstream models are still
> serving yesterday's good data, so they're *potentially impacted* rather than failed. The inventory
> branch isn't touched at all. Impact here means risk, not proof of corruption."

### 0:50 · Diagnose (Incident workbench)
Click the incident and press **Investigate**.
> "The investigator collects evidence, runs deterministic rules, and if a local model is running it
> asks Ollama for a structured diagnosis. Any answer that cites evidence that doesn't exist gets
> thrown away. There's no model on this laptop, so it says *rules-based*. It never pretends."

Click a cited **EV-01** chip; the page scrolls to that evidence.

### 1:10 · Fix it safely
Press **Validate in isolation**.
> "The fix runs on an isolated copy and every contract check re-runs: 13/14 becomes 14/14. And the
> books have to balance. Every input row is published, quarantined or collapsed; nothing disappears silently."

Press **Approve** (add a comment), then **Execute & verify**.
> "Approval is enforced server-side, and the input hashes are re-checked so nothing changed after
> validation. Execution is idempotent, rebuilds the downstream models, re-audits the published data
> from disk, and rolls back if verification fails."

The lifecycle reaches **Resolved**.

### 1:40 · Show judgement (optional)
Run **Schema drift → Medium**, then investigate.
> "Here some customer IDs arrive in a legacy format. A cast would have to *guess*, so ORBIT refuses
> and routes the incident to manual review. Knowing when not to auto-heal is the point."

### 1:55 · Close
> "It's tested end to end: 73 backend tests including the full recovery loop over HTTP, a browser
> test that clicks through this exact flow, measured benchmarks of 1M rows audited in under a
> second, and a labelled evaluation of the investigator."

---

**Likely follow-up questions** and where the answers live:
* *Why not Spark/Kafka/Airflow?* → [engineering-decisions.md](engineering-decisions.md#d1-no-distributed-stack-in-the-prototype)
* *How does it stop the LLM from doing damage?* → README "AI investigation design" and `services/investigator/llm.py`
* *What happens with two remediations at once?* → single-writer lock, DB unique constraint on executions, idempotency key
* *How would this scale?* → [deployment.md](deployment.md#scaling-path)
