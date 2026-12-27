"""The AI gateway: a deterministic policy chain every model call must pass.

    enabled → need → injection → redaction → budget → routing (tier · context · residency)
            → cache (fingerprint) → availability → call → grounding

Each step appends ``{step, verdict, detail}`` to the decision. The first ``deny``/``skip``
verdict stops the chain and the caller falls back to the deterministic rule engine. No step
uses a model: the same policy file, evidence and registry always yield the same decision and
the same request fingerprint, and a fingerprint seen before is answered from the cache.
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from datetime import time as dtime
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from orbit.models import AIDecision, AIResponseCache
from orbit.services import audit
from orbit.services.ai_gateway.guards import estimate_tokens, redact, scan_injection
from orbit.services.ai_gateway.policy import ModelSpec, Policy, load_policy
from orbit.services.investigator.llm import LLMResult, OllamaClient, build_messages
from orbit.services.investigator.schema import Diagnosis, llm_json_schema
from orbit.services.pipelines import new_id

GATEWAY = "system:ai-gateway"
Verdict = Literal["pass", "warn", "skip", "deny", "info", "fail"]
_SCHEMA_SHA = hashlib.sha256(json.dumps(llm_json_schema(), sort_keys=True).encode()).hexdigest()


@dataclass
class GatewayRequest:
    purpose: str
    incident: dict[str, Any]           # id, title, category, severity, asset_id
    evidence: list[dict[str, Any]]     # id, kind, title, payload (str): untrusted
    rules_hint: dict[str, Any]         # trusted deterministic diagnosis
    rules_confidence: str
    actor: str
    enabled: bool = True               # configuration switch (ORBIT_OLLAMA_ENABLED or use_llm)
    forced: bool = False               # an operator explicitly asked for the model


@dataclass
class GatewayResult:
    decision: AIDecision
    llm: LLMResult | None = None
    fallback_reason: str | None = None
    steps: list[dict[str, Any]] = field(default_factory=list)

    @property
    def outcome(self) -> str:
        return self.decision.outcome


def fingerprint(policy: Policy, m: ModelSpec, messages: list[dict]) -> str:
    """Content address of a request: same policy, model, prompt and sampling → same hash."""
    canon = json.dumps({
        "policy_sha256": policy.sha256, "provider": m.provider, "model": m.model, "messages": messages,
        "temperature": policy.reproducibility.temperature, "seed": policy.reproducibility.seed,
        "max_output_tokens": policy.budget.max_output_tokens_per_call, "schema_sha256": _SCHEMA_SHA,
    }, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canon.encode()).hexdigest()


def tokens_used_today(session: Session, now: datetime | None = None) -> int:
    start = datetime.combine((now or datetime.now(UTC)).date(), dtime.min, tzinfo=UTC)
    q = select(func.coalesce(func.sum(AIDecision.input_tokens + AIDecision.output_tokens), 0)).where(
        AIDecision.outcome == "CALLED", AIDecision.created_at >= start)
    return int(session.scalar(q) or 0)


class AIGateway:
    def __init__(self, session: Session, policy: Policy | None = None, client: OllamaClient | None = None):
        self.session = session
        self.policy = policy or load_policy()
        self._client = client  # base client (URL/transport); the model name comes from routing

    # ------------------------------------------------------------------ public
    def run(self, req: GatewayRequest, *, dry_run: bool = False) -> GatewayResult:
        t0 = time.perf_counter()
        p = self.policy
        d = AIDecision(id=new_id("aid"), purpose=req.purpose, incident_id=req.incident.get("id"), actor=req.actor,
                       outcome="DENIED", engine="rules", steps=[], redactions={}, injection={}, input_tokens=0,
                       output_tokens=0, cost_usd=0.0, reference_cost_usd=0.0, policy_version=p.version,
                       policy_sha256=p.sha256, latency_ms=0.0, created_at=datetime.now(UTC))
        res = GatewayResult(decision=d)

        def step(name: str, verdict: Verdict, detail: str, **extra: Any) -> None:
            d.steps = [*d.steps, {"step": name, "verdict": verdict, "detail": detail, **extra}]

        def stop(outcome: str, reason: str) -> GatewayResult:
            d.outcome, res.fallback_reason = outcome, reason
            d.latency_ms = (time.perf_counter() - t0) * 1000
            return res

        # 1. configuration switch
        if not req.enabled:
            step("enabled", "deny", "Model calls are disabled by configuration (ORBIT_OLLAMA_ENABLED=false)")
            return stop("DENIED", "LLM disabled by configuration")
        step("enabled", "pass", "Model calls are enabled")

        # 2. need gate
        if req.forced:
            step("need", "pass", "An operator explicitly requested a model diagnosis")
        elif req.rules_confidence in p.need.skip_when_rules_confidence:
            why = (f"Rule engine confidence is {req.rules_confidence}: a model would add cost and variance, "
                   "not information")
            step("need", "skip", why)
            return stop("SKIPPED", f"AI gateway: {why}")
        else:
            step("need", "pass", f"Rule engine confidence is {req.rules_confidence}: a second opinion is useful")

        # 3. prompt-injection screening of the untrusted evidence
        hits = scan_injection([f"{e['title']}\n{e['payload']}" for e in req.evidence] + [req.incident.get("title", "")])
        d.injection = hits
        if hits:
            names = ", ".join(f"{k}×{v}" for k, v in hits.items())
            if p.injection.on_detect == "rules_only":
                why = f"Possible prompt injection in untrusted evidence ({names}); policy routes it to rules only"
                step("injection", "deny", why)
                return stop("DENIED", f"AI gateway: {why}")
            step("injection", "warn", f"Possible prompt injection ({names}); evidence stays delimited as data")
        else:
            step("injection", "pass", f"No injection patterns in {len(req.evidence)} evidence items")

        # 4. build the prompt, then redact it
        messages = build_messages(req.incident, req.evidence, req.rules_hint)
        red = redact(messages[1]["content"], p.redaction.detectors)
        d.redactions = red.counts
        blocked = [k for k in p.redaction.deny_on if red.counts.get(k)]
        if blocked:
            why = f"Prompt contained {', '.join(blocked)} material; policy never sends it to a model"
            step("redaction", "deny", why, counts=red.counts)
            return stop("DENIED", f"AI gateway: {why}")
        messages = [messages[0], {"role": "user", "content": red.text}]
        total = sum(red.counts.values())
        step("redaction", "pass",
             f"{total} value(s) redacted ({', '.join(f'{k}×{v}' for k, v in red.counts.items())})" if total
             else f"Scanned for {', '.join(p.redaction.detectors)}: nothing to redact", counts=red.counts)

        # 5. budget
        tokens_in = estimate_tokens(messages[0]["content"] + messages[1]["content"])
        max_out = p.budget.max_output_tokens_per_call
        d.input_tokens = tokens_in
        if tokens_in > p.budget.max_input_tokens_per_call:
            why = f"Prompt is ~{tokens_in:,} tokens; the per-call limit is {p.budget.max_input_tokens_per_call:,}"
            step("budget", "deny", why)
            return stop("DENIED", f"AI gateway: {why}")
        used = tokens_used_today(self.session)
        if used + tokens_in + max_out > p.budget.daily_token_budget:
            why = (f"Daily token budget would be exceeded ({used:,} used + ~{tokens_in + max_out:,} requested "
                   f"> {p.budget.daily_token_budget:,})")
            step("budget", "deny", why)
            return stop("DENIED", f"AI gateway: {why}")
        step("budget", "pass", f"~{tokens_in:,} input tokens · {used:,} of {p.budget.daily_token_budget:,} used today",
             used_today=used)

        # 6. routing: tier and context first, then residency, cheapest first, deterministic tie-break
        min_tier = p.routing.min_tier_by_severity.get(str(req.incident.get("severity")), p.routing.tiers[0])
        fits = sorted((m for m in p.models
                       if p.tier_rank(m.tier) >= p.tier_rank(min_tier) and m.context_tokens >= tokens_in + max_out),
                      key=lambda m: (m.cost(tokens_in, max_out), p.tier_rank(m.tier), m.id))
        allowed = [m for m in fits if p.residency_verdict(m)[0]]
        blocked_notes = [f"{m.id}: {p.residency_verdict(m)[1]}" for m in fits if m not in allowed]
        ref = p.model(p.routing.reference_model) if p.routing.reference_model else None
        if not allowed:
            why = f"No registered model satisfies tier ≥ {min_tier}, ~{tokens_in + max_out:,} tokens of context and residency"
            step("routing", "deny", why, blocked=blocked_notes)
            return stop("DENIED", f"AI gateway: {why}")
        step("routing", "pass",
             f"Candidates for tier ≥ {min_tier} (severity {req.incident.get('severity')}), cheapest first: "
             + ", ".join(f"{m.id} ({m.model})" for m in allowed),
             candidates=[m.id for m in allowed], blocked=blocked_notes)

        # 7. cache: a fingerprint seen before is answered byte-for-byte from the cache, even offline
        prints = {m.id: fingerprint(p, m, messages) for m in allowed}
        if p.reproducibility.cache_responses:
            for m in allowed:
                hit = self.session.get(AIResponseCache, prints[m.id])
                if hit is None:
                    continue
                self._choose(d, m, prints[m.id], tokens_in, hit.output_tokens, ref)
                if dry_run:
                    step("cache", "info", f"Dry run: would replay cached response {prints[m.id][:12]} from {m.id}")
                    return stop("CACHE_HIT", "dry run")
                hit.hits += 1
                d.cost_usd = 0.0  # replay costs nothing
                step("cache", "pass", f"Fingerprint {prints[m.id][:12]} seen before: replaying the validated response "
                                      f"(hit #{hit.hits}, no model call)")
                d.outcome, d.engine = "CACHE_HIT", "llm"
                res.llm = LLMResult(Diagnosis.model_validate_json(hit.response), hit.model_name, 0.0, raw=hit.response)
                d.latency_ms = (time.perf_counter() - t0) * 1000
                return res
            step("cache", "info", f"No cached response for fingerprint {prints[allowed[0].id][:12]}")

        if dry_run:
            m = allowed[0]
            self._choose(d, m, prints[m.id], tokens_in, 0, ref)
            step("call", "info", f"Dry run: would call {m.id} ({m.model}, {m.location}) at temperature "
                                 f"{p.reproducibility.temperature}, seed {p.reproducibility.seed}")
            return stop("CALLED", "dry run")

        # 8. availability: first allowed candidate that is actually served
        last_err = "no client adapter"
        for m in allowed:
            if m.provider != "ollama":
                step("availability", "warn", f"{m.id}: no client adapter for provider {m.provider}")
                continue
            client = self._client_for(m)
            ok, why = client.available()
            if not ok:
                last_err = why
                step("availability", "warn", f"{m.id}: {why}")
                continue
            step("availability", "pass", f"{m.id} ({m.model}) is served locally")
            # 9. call
            r = client.diagnose(messages, options={"temperature": p.reproducibility.temperature,
                                                    "seed": p.reproducibility.seed, "num_predict": max_out})
            out_tokens = r.output_tokens if r.output_tokens is not None else estimate_tokens(r.raw or "")
            self._choose(d, m, prints[m.id], r.input_tokens or tokens_in, out_tokens, ref)
            d.input_tokens = r.input_tokens or tokens_in
            res.llm = r
            if r.diagnosis is None:
                step("call", "fail", f"{m.id} answered in {r.latency_ms:.0f} ms but the output was rejected: {r.error}")
                d.outcome = "FAILED"
                res.fallback_reason = f"LLM output rejected: {r.error}"
            else:
                step("call", "pass", f"{m.id} answered in {r.latency_ms:.0f} ms with schema-valid JSON")
                d.outcome, d.engine = "CALLED", "llm"
                if p.reproducibility.cache_responses:
                    self.session.merge(AIResponseCache(fingerprint=prints[m.id], model_name=m.model,
                                                       response=r.raw or "", output_tokens=out_tokens, hits=0))
            d.latency_ms = (time.perf_counter() - t0) * 1000
            return res
        step("availability", "fail", f"No allowed model is being served, so the rule engine answers ({last_err})")
        return stop("FAILED", last_err)

    def finalize(self, res: GatewayResult, *, engine: str, investigation_id: str | None = None,
                 grounding: dict[str, Any] | None = None) -> AIDecision:
        """Records the grounding verdict and the final engine, then persists and audits the decision."""
        d = res.decision
        if grounding is not None and res.llm is not None and res.llm.diagnosis is not None:
            ok = bool(grounding.get("valid"))
            d.steps = [*d.steps, {"step": "grounding", "verdict": "pass" if ok else "fail",
                                  "detail": (f"All {len(grounding.get('cited_evidence', []))} citations exist and the "
                                             "category matches the detector") if ok else
                                  (f"Rejected: unknown evidence {grounding.get('unknown_evidence_ids')}, unknown assets "
                                   f"{grounding.get('unknown_assets')}, category match "
                                   f"{grounding.get('category_matches_detector')}")}]
        d.engine, d.investigation_id = engine, investigation_id
        self.session.add(d)
        self.session.flush()
        last = next((s for s in reversed(d.steps) if s["verdict"] in ("deny", "skip", "fail")), d.steps[-1] if d.steps else None)
        audit.record(self.session, actor=GATEWAY, action="ai.decision", entity_type="ai_decision", entity_id=d.id,
                     incident_id=d.incident_id,
                     message=f"{d.outcome}" + (f" via {d.model_id}" if d.model_id and d.outcome in ("CALLED", "CACHE_HIT") else "")
                             + (f": {last['detail']}" if last and d.outcome not in ("CALLED", "CACHE_HIT") else ""),
                     payload={"outcome": d.outcome, "engine": d.engine, "model_id": d.model_id,
                              "fingerprint": d.fingerprint, "input_tokens": d.input_tokens,
                              "output_tokens": d.output_tokens, "cost_usd": d.cost_usd,
                              "policy_version": d.policy_version, "policy_sha256": d.policy_sha256})
        return d

    # ------------------------------------------------------------------ helpers
    def _client_for(self, m: ModelSpec) -> OllamaClient:
        base = self._client
        return OllamaClient(base_url=base.base_url if base else None, model=m.model,
                            timeout=base.timeout if base else None, transport=base._transport if base else None)

    @staticmethod
    def _choose(d: AIDecision, m: ModelSpec, fp: str, tokens_in: int, tokens_out: int, ref: ModelSpec | None) -> None:
        d.model_id, d.model_name, d.location, d.fingerprint = m.id, m.model, m.location, fp
        d.output_tokens = tokens_out
        d.cost_usd = m.cost(tokens_in, tokens_out)
        d.reference_cost_usd = ref.cost(tokens_in, tokens_out) if ref else 0.0
