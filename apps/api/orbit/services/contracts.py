"""Data contracts: declarative schema + quality expectations per source dataset.

Contracts live as YAML in ``pipelines/contracts`` and are the single source of truth
for schema validation, quality-check generation and remediation safety checks.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

import pyarrow as pa
import yaml
from pydantic import BaseModel, Field, field_validator

from orbit.config import get_settings

LogicalType = Literal["BIGINT", "DOUBLE", "VARCHAR", "DATE", "TIMESTAMP", "BOOLEAN"]

ARROW_TYPES: dict[str, pa.DataType] = {
    "BIGINT": pa.int64(),
    "DOUBLE": pa.float64(),
    "VARCHAR": pa.string(),
    "DATE": pa.date32(),
    "TIMESTAMP": pa.timestamp("us"),
    "BOOLEAN": pa.bool_(),
}


def arrow_to_logical(t: pa.DataType) -> str:
    """Map an observed Arrow type onto the contract's logical type vocabulary."""
    if pa.types.is_integer(t):
        return "BIGINT"
    if pa.types.is_floating(t) or pa.types.is_decimal(t):
        return "DOUBLE"
    if pa.types.is_string(t) or pa.types.is_large_string(t):
        return "VARCHAR"
    if pa.types.is_date(t):
        return "DATE"
    if pa.types.is_timestamp(t):
        return "TIMESTAMP"
    if pa.types.is_boolean(t):
        return "BOOLEAN"
    return str(t).upper()


class ColumnSpec(BaseModel):
    name: str
    type: LogicalType
    nullable: bool = True
    max_null_rate: float | None = Field(default=None, ge=0, le=1)
    accepted_values: list[str] | None = None
    min: float | None = None
    max: float | None = None


class ForeignKeySpec(BaseModel):
    column: str
    references: str  # "<contract>.<column>"
    severity: Literal["blocking", "warn"] = "blocking"

    @property
    def ref_contract(self) -> str:
        return self.references.split(".")[0]

    @property
    def ref_column(self) -> str:
        return self.references.split(".")[1]


class FreshnessSpec(BaseModel):
    max_lag_days: int = 0


class VolumeSpec(BaseModel):
    """Statistical volume check: distinct primary keys delivered vs the source's own published history.

    A batch is anomalous only when it is *both* statistically unusual (robust z-score over a
    median/MAD baseline above ``z_threshold``) *and* practically large (relative change of at
    least ``min_relative_change``). The second condition keeps a near-constant history from
    flagging a one-row wobble.
    """

    window: int = Field(default=14, ge=3)
    min_history: int = Field(default=5, ge=3)
    z_threshold: float = Field(default=3.5, gt=0)
    min_relative_change: float = Field(default=0.2, ge=0, lt=1)
    severity: Literal["blocking", "warn"] = "blocking"


class Contract(BaseModel):
    name: str
    version: int
    owner: str
    description: str
    cadence: Literal["daily", "snapshot"]
    primary_key: str
    columns: list[ColumnSpec]
    foreign_keys: list[ForeignKeySpec] = []
    freshness: FreshnessSpec | None = None
    volume: VolumeSpec | None = None

    @field_validator("columns")
    @classmethod
    def _unique_columns(cls, cols: list[ColumnSpec]) -> list[ColumnSpec]:
        names = [c.name for c in cols]
        if len(names) != len(set(names)):
            raise ValueError("duplicate column names in contract")
        return cols

    def column(self, name: str) -> ColumnSpec:
        for c in self.columns:
            if c.name == name:
                return c
        raise KeyError(name)

    @property
    def column_names(self) -> list[str]:
        return [c.name for c in self.columns]

    def arrow_schema(self) -> pa.Schema:
        return pa.schema([pa.field(c.name, ARROW_TYPES[c.type], nullable=c.nullable) for c in self.columns])

    @property
    def raw_asset(self) -> str:
        return f"{self.name}_raw"

    @property
    def clean_asset(self) -> str:
        return f"{self.name}_clean"

    @property
    def source_asset(self) -> str:
        return f"{self.name}_source"


def load_contract(path: Path) -> Contract:
    with path.open(encoding="utf-8") as fh:
        return Contract.model_validate(yaml.safe_load(fh))


@lru_cache(maxsize=4)
def _load_all(contracts_dir: str) -> dict[str, Contract]:
    out: dict[str, Contract] = {}
    for p in sorted(Path(contracts_dir).glob("*.yaml")):
        c = load_contract(p)
        out[c.name] = c
    return out


def contracts() -> dict[str, Contract]:
    return _load_all(str(get_settings().contracts_dir))


def get_contract(name: str) -> Contract:
    return contracts()[name]


# Ingestion order respects foreign-key dependencies (referenced data first).
INGESTION_ORDER = ["customers", "products", "inventory", "orders", "payments"]
