"""Deterministic diagnostic rules.

Runs on every investigation — as the primary diagnosis when no LLM is available, and as
the reference the LLM output is cross-checked against. Every sentence is built from
persisted evidence; if a needed fact is absent, the diagnosis says so rather than
filling the gap.
"""

from __future__ import annotations

from typing import Any

from orbit.models import IncidentCategory, IncidentEvidence
from orbit.services.investigator.schema import Diagnosis

C = IncidentCategory


def _by_kind(evidence: list[IncidentEvidence]) -> dict[str, list[IncidentEvidence]]:
    out: dict[str, list[IncidentEvidence]] = {}
    for e in evidence:
        out.setdefault(e.kind, []).append(e)
    return out


def diagnose(category: str, asset_id: str, evidence: list[IncidentEvidence], recommendation: dict[str, Any]) -> Diagnosis:
    k = _by_kind(evidence)
    checks = k.get("FAILED_CHECK", [])
    primary = checks[0].payload if checks else {}
    cite = [e.label for e in checks]
    impact_ev = k.get("LINEAGE_IMPACT", [])
    impacted = [i["asset_id"] for i in impact_ev[0].payload.get("downstream", [])] if impact_ev else []
    cite += [e.label for e in impact_ev]
    history = k.get("RUN_HISTORY", [])
    streak = history[0].payload.get("consecutive_successes_before_incident") if history else None
    trend = k.get("CHECK_TREND", [])
    prev_pass = trend[0].payload.get("previous_pass_count") if trend else None
    feas = k.get("REMEDIATION_FEASIBILITY", [])
    cite += [e.label for e in history + trend + feas]
    regression = (f" The same pipeline succeeded {streak} consecutive time(s) before this run"
                  + (f" and this check passed {prev_pass} of its last recorded executions" if prev_pass else "")
                  + ", which points to a change in the incoming data rather than in the pipeline code."
                  if streak else "")
    remediation_text = (f"{recommendation['title']}: {recommendation['rationale']}" if recommendation.get("template")
                        else f"No automated remediation is safe. {recommendation.get('rationale', '')}")
    missing_info: list[str] = []
    risks: list[str] = []
    cat = C(category)

    if cat == C.SCHEMA_DRIFT:
        diff = (k.get("SCHEMA_DIFF") or [None])[0]
        mism = (diff.payload.get("type_mismatches") if diff else primary.get("type_mismatches")) or []
        if diff:
            cite.append(diff.label)
        cols = ", ".join(f"`{m['column']}` ({m['expected']} → {m['observed']})" for m in mism) or "unknown columns"
        summary = f"Incoming batch for {asset_id} violates its contract: type change on {cols}."
        root = (f"The upstream export changed the physical type of {cols}. The contract (v{diff.payload.get('contract_version') if diff else '?'}) "
                "still declares the original type, so the whole batch was held before publication." + regression)
        f = feas[0].payload if feas else {}
        if f.get("non_castable_values"):
            root += (f" {f['non_castable_values']} values are not numeric (e.g. {', '.join(map(str, f.get('examples', [])))}), "
                     "suggesting a legacy identifier format was introduced upstream.")
            missing_info.append("Confirmation from the source owner whether legacy-format IDs map to existing customers")
        risks += ["Joining string IDs to integer keys silently drops or mis-matches rows downstream",
                  "Downstream revenue reporting excludes this business date until the batch is published"]
        confidence = "high"
    elif cat == C.DUPLICATE_KEYS:
        p = primary
        summary = (f"{p.get('duplicate_keys_within_batch', 0) + p.get('keys_already_published', 0):,} duplicated primary-key "
                   f"values detected in {asset_id}.")
        root = (f"The batch contains {p.get('surplus_rows_within_batch', 0):,} surplus copies of in-batch keys "
                f"({p.get('conflicting_keys_within_batch', 0):,} keys with conflicting payloads) and "
                f"{p.get('keys_already_published', 0):,} keys that were already published "
                f"({p.get('exact_replays_of_published_rows', 0):,} exact replays). This pattern is consistent with an "
                "upstream retry re-sending rows." + regression)
        if p.get("conflicting_keys_within_batch"):
            risks.append("Conflicting payloads for the same key: no copy can be chosen automatically; they are quarantined")
        risks.append("Publishing duplicates would double-count revenue in revenue_mart and executive_dashboard")
        confidence = "high"
    elif cat == C.NULL_RATE_ANOMALY:
        p = primary
        obs, exp = p.get("observed_null_rate"), p.get("expected_null_rate")
        summary = f"`{p.get('column')}` in {asset_id} is null in {obs:.1%} of rows (contract allows {exp:.0%})."
        root = (f"{p.get('null_count', p.get('failed_rows', 0)):,} of {p.get('total_rows', 0):,} rows arrived without "
                f"`{p.get('column')}`. The check history shows this column was previously populated." if prev_pass else
                f"{p.get('failed_rows', 0):,} of {p.get('total_rows', 0):,} rows arrived without `{p.get('column')}`.")
        root += regression
        risks += ["Quarantining rows understates the day's totals until the upstream system re-sends them",
                  "Null amounts would otherwise be treated as zero revenue by downstream aggregations"]
        missing_info.append("Upstream processor changelog or incident notice for the affected date")
        confidence = "high" if prev_pass else "medium"
    elif cat == C.REFERENTIAL_INTEGRITY:
        p = primary
        summary = (f"{p.get('failed_rows', 0):,} rows in {asset_id} reference `{p.get('references')}` values that "
                   "do not exist in published data.")
        root = (f"Orphaned values (e.g. {', '.join(map(str, p.get('orphan_values', [])[:5]))}) are absent from the "
                "referenced master data. Either the master data is incomplete or the references are invalid." + regression)
        missing_info.append("Whether a customer-master delivery is pending for the orphaned IDs")
        risks += ["If master data is merely late, quarantined rows must be replayed once it lands",
                  "Publishing orphans would drop rows from inner joins in downstream models"]
        confidence = "medium"
    elif cat == C.MISSING_BATCH:
        p = primary
        last = p.get("last_successful_ingestion") or {}
        summary = (f"No batch arrived for {asset_id} on {', '.join(p.get('missing_business_dates', []))}; "
                   f"latest arrival is {p.get('latest_business_date')}.")
        root = ("The scheduled delivery did not land in the ingestion zone. The last successful ingestion was batch "
                f"{last.get('batch_id', 'unknown')} at {last.get('processed_at', 'unknown')}. Downstream models are "
                "serving data that is missing this business date.")
        f = feas[0].payload if feas else {}
        if f.get("retained_upstream"):
            root += " The upstream archive still retains the batch, so a replay is possible."
        else:
            missing_info.append("Whether the upstream system can re-export the missing date")
        risks += ["Daily revenue for the missing date reads as zero in the executive dashboard"]
        confidence = "high"
    elif cat == C.VOLUME_ANOMALY:
        p = primary
        hist = p.get("history") or []
        drop = p.get("direction") == "drop"
        summary = (f"{asset_id} received {p.get('observed_keys', '?'):,} distinct keys against a median of "
                   f"{p.get('median', 0):,.0f} over the last {len(hist)} published batches "
                   f"({p.get('relative_change', 0):+.0%}, robust z {p.get('robust_z', 0):+.1f}).")
        root = ((f"The batch is a statistical outlier for this source (expected {p.get('expected_low', '?'):,}–"
                 f"{p.get('expected_high', '?'):,} keys). Every delivered row passed the row-level contract checks, so "
                 "the rows themselves are valid: the problem is what is missing (or extra). "
                 + ("This pattern is consistent with a partial or truncated export upstream."
                    if drop else "This pattern is consistent with a duplicated or widened export upstream."))
                + regression)
        f = feas[0].payload if feas else {}
        if f.get("archive_keys") is not None:
            root += (f" The upstream archive holds a version of this batch with {f['archive_keys']:,} keys"
                     + (", which is within the expected range." if f.get("archive_in_range") else ", which is also out of range."))
        else:
            missing_info.append("Whether the source system can re-export the complete batch")
        missing_info.append("Whether the business date had a genuine reason for unusual volume (holiday, outage, promotion)")
        risks += ["Publishing a partial batch would understate the day's orders and revenue in every downstream model"
                  if drop else "Publishing an inflated batch would overstate downstream totals"]
        confidence = "medium"  # the statistics establish *that* volume is wrong, not *why*
    else:
        summary = f"{category} on {asset_id}."
        root = "; ".join(e.title for e in checks) or "Insufficient evidence."
        confidence = "low"
        missing_info.append("Additional evidence: this category has no dedicated diagnostic rule")

    return Diagnosis(
        summary=summary,
        category=cat,
        root_cause=root,
        supporting_evidence=list(dict.fromkeys(cite)) or ["EV-01"],
        impacted_assets=impacted,
        suggested_remediation=remediation_text,
        risks=risks,
        confidence=confidence,  # type: ignore[arg-type]
        confidence_rationale=("Rule-based: the failed check deterministically identifies the failure mode; "
                              "this is a qualitative label, not a calibrated probability."),
        evidence_sufficient=bool(checks),
        additional_information_needed=missing_info,
    )
