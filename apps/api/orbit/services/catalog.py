"""Declarative platform topology: assets, pipelines, lineage edges and quality checks.

Seeding is idempotent (merge by primary key) so it can run on every startup.
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from orbit.models import Asset, AssetType, LineageEdge, Pipeline, PipelineKind, QualityCheck
from orbit.services.contracts import INGESTION_ORDER, contracts
from orbit.services.quality import define_checks, transform_row_count_check

SOURCE_SYSTEMS = {
    "customers": "Storefront OLTP · customers export",
    "products": "PIM · product catalogue feed",
    "inventory": "WMS · stock level snapshot",
    "orders": "Storefront OLTP · daily orders export",
    "payments": "Payment processor · settlement file",
}


@dataclass(frozen=True)
class TransformSpec:
    pipeline_id: str
    sql_file: str
    inputs: tuple[str, ...]
    output: str
    output_type: AssetType
    description: str


TRANSFORMS: list[TransformSpec] = [
    TransformSpec("build_customer_analytics", "customer_analytics.sql", ("customers_clean", "orders_clean"),
                  "customer_analytics", AssetType.ANALYTICS, "Customer lifetime value and activity model."),
    TransformSpec("build_revenue_mart", "revenue_mart.sql", ("orders_clean", "payments_clean", "products_clean"),
                  "revenue_mart", AssetType.ANALYTICS,
                  "Daily revenue by category reconciled against captured payments."),
    TransformSpec("build_executive_dashboard", "executive_dashboard.sql", ("revenue_mart",),
                  "executive_dashboard", AssetType.DASHBOARD, "Top-line KPIs consumed by the executive BI board."),
    TransformSpec("build_inventory_dashboard", "inventory_dashboard.sql", ("inventory_clean", "products_clean"),
                  "inventory_dashboard", AssetType.DASHBOARD, "Stock position and low-stock alerts by category."),
]

TRANSFORM_BY_ID = {t.pipeline_id: t for t in TRANSFORMS}


def ingestion_pipeline_id(source: str) -> str:
    return f"ingest_{source}"


def seed_catalog(session: Session) -> None:
    cs = contracts()
    order = 0
    for name in INGESTION_ORDER:
        c = cs[name]
        pid = ingestion_pipeline_id(name)
        session.merge(Pipeline(
            id=pid, name=f"Ingest {name}", kind=PipelineKind.INGESTION,
            description=f"Write-audit-publish ingestion of `{name}` batches validated against contract v{c.version}.",
            source=SOURCE_SYSTEMS[name], destination=c.clean_asset,
            schedule="daily" if c.cadence == "daily" else "on arrival (snapshot)",
            contract_name=name, order_index=order,
        ))
        order += 1
    for t in TRANSFORMS:
        session.merge(Pipeline(
            id=t.pipeline_id, name=t.pipeline_id.replace("_", " ").capitalize(), kind=PipelineKind.TRANSFORMATION,
            description=t.description, source=", ".join(t.inputs), destination=t.output, schedule="after ingestion",
            sql_file=t.sql_file, order_index=order,
        ))
        order += 1
    session.flush()

    def asset(id_: str, name: str, type_: AssetType, layer: str, desc: str, owner: str = "",
              location: str | None = None, contract: str | None = None, producer: str | None = None) -> None:
        existing = session.get(Asset, id_)
        if existing is None:
            session.add(Asset(id=id_, name=name, asset_type=type_, layer=layer, description=desc, owner=owner,
                              location=location, contract_name=contract, produced_by_pipeline_id=producer))
        else:
            existing.name, existing.asset_type, existing.layer, existing.description = name, type_, layer, desc
            existing.owner, existing.location, existing.contract_name = owner, location, contract
            existing.produced_by_pipeline_id = producer

    edges: list[tuple[str, str, str | None]] = []
    for name in INGESTION_ORDER:
        c = cs[name]
        pid = ingestion_pipeline_id(name)
        asset(c.source_asset, SOURCE_SYSTEMS[name], AssetType.SOURCE, "source",
              f"Upstream system delivering `{name}` batches.", c.owner, f"landing/{name}", name)
        asset(c.raw_asset, c.raw_asset, AssetType.RAW, "raw",
              f"Immutable copy of every landed `{name}` batch; contract checks run here.", c.owner,
              f"raw/{name}", name, pid)
        asset(c.clean_asset, c.clean_asset, AssetType.CURATED, "clean",
              f"Published, contract-valid `{name}` partitions. {c.description}", c.owner, f"clean/{name}", name, pid)
        edges += [(c.source_asset, c.raw_asset, pid), (c.raw_asset, c.clean_asset, pid)]
    for t in TRANSFORMS:
        asset(t.pipeline_id, t.pipeline_id, AssetType.TRANSFORMATION, "transform",
              f"DuckDB SQL model `{t.sql_file}`.", "analytics-eng@orbit.example", f"pipelines/transformations/{t.sql_file}",
              None, t.pipeline_id)
        asset(t.output, t.output, t.output_type, "analytics" if t.output_type == AssetType.ANALYTICS else "serving",
              t.description, "analytics-eng@orbit.example", f"curated/{t.output}.parquet", None, t.pipeline_id)
        edges += [(i, t.pipeline_id, t.pipeline_id) for i in t.inputs] + [(t.pipeline_id, t.output, t.pipeline_id)]
    session.flush()

    session.execute(delete(LineageEdge))
    for up, down, pid in edges:
        session.add(LineageEdge(upstream_id=up, downstream_id=down, pipeline_id=pid))

    existing_checks = {c.id for c in session.scalars(select(QualityCheck))}
    defs = [d for name in INGESTION_ORDER for d in define_checks(cs[name])]
    defs += [transform_row_count_check(t.output) for t in TRANSFORMS]
    for d in defs:
        row = QualityCheck(id=d.id, asset_id=d.asset_id, check_type=d.check_type, column_name=d.column,
                           severity=d.severity, description=d.description, params=d.params)
        if d.id in existing_checks:
            session.merge(row)
        else:
            session.add(row)
    session.flush()
