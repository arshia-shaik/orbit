"""Structured investigation output — the contract both the rules engine and the LLM must meet."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from orbit.models import IncidentCategory


class Diagnosis(BaseModel):
    summary: str = Field(min_length=10, max_length=600)
    category: IncidentCategory
    root_cause: str = Field(min_length=10, max_length=1200)
    supporting_evidence: list[str] = Field(min_length=1, max_length=12, description="Evidence labels, e.g. EV-01")
    impacted_assets: list[str] = Field(default_factory=list, max_length=30)
    suggested_remediation: str = Field(min_length=5, max_length=800)
    risks: list[str] = Field(default_factory=list, max_length=8)
    confidence: Literal["low", "medium", "high"]
    confidence_rationale: str = Field(min_length=5, max_length=500)
    evidence_sufficient: bool
    additional_information_needed: list[str] = Field(default_factory=list, max_length=8)


def llm_json_schema() -> dict:
    """JSON schema passed to Ollama's structured-output ``format`` parameter."""
    return Diagnosis.model_json_schema()
