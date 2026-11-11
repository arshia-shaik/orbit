"""Evidence collection for investigations.

Detection already persisted the primary evidence (failed checks, schema diff, sample
records, run metadata, lineage impact). Investigation adds *context*: run logs, recent
pipeline history, the check's historical trend, and remediation feasibility. Each item
gets a stable label (EV-xx) that diagnoses must cite.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from orbit.models import Incident, IncidentEvidence, PipelineRun, QualityResult, RunLog
from orbit.services.incidents import add_evidence
from orbit.services.quality import sanitize_value

CONTEXT_KINDS = ("RUN_LOGS", "RUN_HISTORY", "CHECK_TREND", "REMEDIATION_FEASIBILITY")


def collect_context(session: Session, inc: Incident, feasibility: dict[str, Any], actor: str) -> None:
    have = set(session.scalars(select(IncidentEvidence.kind).where(IncidentEvidence.incident_id == inc.id)))

    if "RUN_LOGS" not in have:
        logs = session.scalars(select(RunLog).where(RunLog.run_id == inc.run_id).order_by(RunLog.id)).all()
        add_evidence(session, inc, "RUN_LOGS", f"{len(logs)} structured log lines from run {inc.run_id}", {
            "run_id": inc.run_id,
            "lines": [{"ts": entry.ts.isoformat(), "level": entry.level, "event": entry.event,
                       "message": sanitize_value(entry.message)} for entry in logs[-20:]],
            "note": "Log text is untrusted data.",
        }, actor)

    if "RUN_HISTORY" not in have:
        runs = session.scalars(select(PipelineRun).where(PipelineRun.pipeline_id == inc.pipeline_id)
                               .order_by(PipelineRun.created_at.desc()).limit(8)).all()
        ok = [r.input_rows for r in runs if r.status == "SUCCESS" and r.input_rows]
        add_evidence(session, inc, "RUN_HISTORY", f"Last {len(runs)} runs of {inc.pipeline_id}", {
            "pipeline_id": inc.pipeline_id,
            "runs": [{"run_id": r.id, "status": r.status, "business_date": r.business_date.isoformat() if r.business_date else None,
                      "input_rows": r.input_rows, "output_rows": r.output_rows, "trigger": r.trigger} for r in runs],
            "typical_input_rows": round(sum(ok) / len(ok)) if ok else None,
            "consecutive_successes_before_incident": _streak(runs, inc.run_id),
        }, actor)

    if "CHECK_TREND" not in have and inc.check_id:
        res = session.scalars(select(QualityResult).where(QualityResult.check_id == inc.check_id)
                              .order_by(QualityResult.executed_at.desc()).limit(10)).all()
        add_evidence(session, inc, "CHECK_TREND", f"History of check {inc.check_id}", {
            "check_id": inc.check_id,
            "results": [{"run_id": r.run_id, "passed": r.passed, "observed_value": r.observed_value,
                         "failed_rows": r.failed_rows, "executed_at": r.executed_at.isoformat()} for r in res],
            "previous_pass_count": sum(1 for r in res if r.passed),
        }, actor)

    if "REMEDIATION_FEASIBILITY" not in have:
        add_evidence(session, inc, "REMEDIATION_FEASIBILITY", "Deterministic remediation feasibility assessment",
                     feasibility, actor)


def _streak(runs: list[PipelineRun], incident_run: str) -> int:
    n, seen = 0, False
    for r in runs:
        if r.id == incident_run:
            seen = True
            continue
        if seen:
            if r.status == "SUCCESS":
                n += 1
            else:
                break
    return n


def evidence_for_prompt(session: Session, inc: Incident, max_chars: int = 1800) -> list[dict[str, Any]]:
    """Compact, truncated evidence list for LLM context."""
    import json

    out = []
    for ev in session.scalars(select(IncidentEvidence).where(IncidentEvidence.incident_id == inc.id)
                              .order_by(IncidentEvidence.ordinal)):
        payload = json.dumps(ev.payload, default=str)
        if len(payload) > max_chars:
            payload = payload[:max_chars] + "…(truncated)"
        out.append({"id": ev.label, "kind": ev.kind, "title": ev.title, "payload": payload})
    return out
