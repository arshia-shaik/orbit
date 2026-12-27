"""Typed, hashed AI policy loaded from ``pipelines/ai/policy.yaml``."""

from __future__ import annotations

import hashlib
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field, model_validator

from orbit.config import get_settings

Detector = Literal["email", "phone", "payment_card", "ipv4", "secret"]


class ModelSpec(BaseModel):
    id: str
    provider: str
    model: str
    location: Literal["local", "remote"]
    tier: str
    context_tokens: int = Field(gt=0)
    usd_per_1k_input: float = Field(ge=0)
    usd_per_1k_output: float = Field(ge=0)

    def cost(self, tokens_in: int, tokens_out: int) -> float:
        return round(tokens_in / 1000 * self.usd_per_1k_input + tokens_out / 1000 * self.usd_per_1k_output, 6)


class NeedRule(BaseModel):
    skip_when_rules_confidence: list[Literal["low", "medium", "high"]] = ["high"]


class RedactionRule(BaseModel):
    detectors: list[Detector]
    deny_on: list[Detector] = []


class InjectionRule(BaseModel):
    on_detect: Literal["rules_only", "allow_wrapped"] = "rules_only"


class ResidencyRule(BaseModel):
    allowed_locations: list[Literal["local", "remote"]] = ["local"]


class BudgetRule(BaseModel):
    max_input_tokens_per_call: int = Field(gt=0)
    max_output_tokens_per_call: int = Field(gt=0)
    daily_token_budget: int = Field(gt=0)


class ReproRule(BaseModel):
    temperature: float = 0
    seed: int = 7
    cache_responses: bool = True


class RoutingRule(BaseModel):
    min_tier_by_severity: dict[str, str] = {}
    tiers: list[str]
    reference_model: str | None = None


class Policy(BaseModel):
    version: int
    name: str
    need: NeedRule
    redaction: RedactionRule
    injection: InjectionRule
    residency: ResidencyRule
    budget: BudgetRule
    reproducibility: ReproRule
    routing: RoutingRule
    models: list[ModelSpec]
    sha256: str = ""  # of the policy file bytes; set by the loader

    @model_validator(mode="after")
    def _consistent(self) -> Policy:
        ids = [m.id for m in self.models]
        if len(ids) != len(set(ids)):
            raise ValueError("model ids must be unique")
        for m in self.models:
            if m.tier not in self.routing.tiers:
                raise ValueError(f"model {m.id}: tier {m.tier!r} is not in routing.tiers")
        for sev, tier in self.routing.min_tier_by_severity.items():
            if tier not in self.routing.tiers:
                raise ValueError(f"severity {sev}: tier {tier!r} is not in routing.tiers")
        if self.routing.reference_model and self.routing.reference_model not in ids:
            raise ValueError("routing.reference_model must name a model in the registry")
        return self

    def tier_rank(self, tier: str) -> int:
        return self.routing.tiers.index(tier)

    def model(self, model_id: str) -> ModelSpec | None:
        return next((m for m in self.models if m.id == model_id), None)

    def residency_verdict(self, m: ModelSpec) -> tuple[bool, str]:
        if m.location in self.residency.allowed_locations:
            return True, f"{m.location} inference is allowed"
        return False, f"blocked by residency: {m.location} inference is not in {self.residency.allowed_locations}"


def policy_path() -> Path:
    return get_settings().pipelines_dir / "ai" / "policy.yaml"


@lru_cache(maxsize=4)
def _load(path: str, mtime_ns: int) -> Policy:
    raw = Path(path).read_bytes()
    p = Policy.model_validate(yaml.safe_load(raw))
    p.sha256 = hashlib.sha256(raw).hexdigest()
    return p


def load_policy(path: Path | None = None) -> Policy:
    """Loads and validates the policy; re-reads automatically when the file changes."""
    path = path or policy_path()
    return _load(str(path), path.stat().st_mtime_ns)
