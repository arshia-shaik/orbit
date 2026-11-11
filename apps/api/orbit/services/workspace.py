"""Sandbox workspace: the only place where pipelines, chaos and remediation write data.

Layout (per workspace)::

    landing/<source>/<batch_id>.parquet      batches delivered by upstream systems
    archive/<source>/<batch_id>.parquet      the upstream system's own copy (enables replay)
    raw/<source>/<batch_id>.parquet          immutable copy of every landed batch (audit layer)
    clean/<source>/<batch_id>.parquet        published, contract-valid partitions
    quarantine/<source>/<batch_id>.parquet   rows removed by an approved remediation
    curated/<model>.parquet                  DuckDB transformation outputs
    remediation/<plan_id>/...                isolated working copies for validation

The canonical baseline (``data/baseline``) is never written to after generation; reset
verifies its hashes and rebuilds the sandbox from it.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from orbit.config import get_settings
from orbit.services.contracts import Contract, get_contract
from orbit.services.generator import file_hash, write_parquet


class BaselineIntegrityError(RuntimeError):
    pass


class Workspace:
    def __init__(self, root: Path | None = None):
        self.root = root or get_settings().sandbox_dir

    # paths -------------------------------------------------------------------------
    def landing(self, source: str) -> Path:
        return self.root / "landing" / source

    def archive(self, source: str) -> Path:
        return self.root / "archive" / source

    def raw(self, source: str) -> Path:
        return self.root / "raw" / source

    def clean(self, source: str) -> Path:
        return self.root / "clean" / source

    def quarantine(self, source: str) -> Path:
        return self.root / "quarantine" / source

    def curated(self, model: str) -> Path:
        return self.root / "curated" / f"{model}.parquet"

    def remediation(self, plan_id: str) -> Path:
        return self.root / "remediation" / plan_id

    def batch_file(self, layer: str, source: str, batch_id: str) -> Path:
        return getattr(self, layer)(source) / f"{batch_id}.parquet"

    # lifecycle ---------------------------------------------------------------------
    def reset_from_baseline(self, baseline_dir: Path) -> dict:
        manifest = verify_baseline(baseline_dir)
        if self.root.exists():
            shutil.rmtree(self.root)
        for b in manifest["batches"]:
            src = baseline_dir / "landing" / b["source"] / f"{b['batch_id']}.parquet"
            for layer in ("landing", "archive"):
                dst = self.batch_file(layer, b["source"], b["batch_id"])
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)  # fresh mtime = arrival time
        (self.root / "curated").mkdir(parents=True, exist_ok=True)
        return manifest

    # io ----------------------------------------------------------------------------
    def landed_batches(self, source: str) -> list[Path]:
        d = self.landing(source)
        return sorted(d.glob("*.parquet")) if d.exists() else []

    def clean_files(self, source: str) -> list[Path]:
        d = self.clean(source)
        return sorted(d.glob("*.parquet")) if d.exists() else []

    def publish(self, source: str, batch_id: str, table: pa.Table) -> Path:
        dst = self.batch_file("clean", source, batch_id)
        write_parquet(table, dst)
        return dst

    def write_quarantine(self, source: str, batch_id: str, table: pa.Table) -> Path:
        dst = self.batch_file("quarantine", source, batch_id)
        write_parquet(table, dst)
        return dst

    def copy_atomic(self, src: Path, dst: Path) -> None:
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_suffix(dst.suffix + ".tmp")
        shutil.copy2(src, tmp)
        tmp.replace(dst)

    # duckdb ------------------------------------------------------------------------
    def register_clean_views(
        self, con: duckdb.DuckDBPyConnection, exclude_batch: tuple[str, str] | None = None
    ) -> None:
        """Expose ``<source>_clean`` views over published partitions.

        ``exclude_batch=(source, batch_id)`` hides one partition so a batch being
        (re)validated is compared against *other* published data only.
        """
        from orbit.services.contracts import contracts

        for name, contract in contracts().items():
            files = self.clean_files(name)
            if exclude_batch and exclude_batch[0] == name:
                files = [f for f in files if f.stem != exclude_batch[1]]
            view = contract.clean_asset
            if files:
                file_list = ", ".join(f"'{f.as_posix()}'" for f in files)
                con.execute(
                    f"CREATE OR REPLACE VIEW {view} AS SELECT * FROM read_parquet([{file_list}], union_by_name=false)"
                )
            else:
                con.register(f"__empty_{name}", contract.arrow_schema().empty_table())
                con.execute(f"CREATE OR REPLACE VIEW {view} AS SELECT * FROM __empty_{name}")

    def register_curated_views(self, con: duckdb.DuckDBPyConnection) -> None:
        d = self.root / "curated"
        for f in sorted(d.glob("*.parquet")) if d.exists() else []:
            con.execute(f"CREATE OR REPLACE VIEW {f.stem} AS SELECT * FROM read_parquet('{f.as_posix()}')")

    def clean_row_count(self, source: str) -> int:
        return sum(pq.ParquetFile(f).metadata.num_rows for f in self.clean_files(source))


def read_batch(path: Path) -> pa.Table:
    return pq.read_table(path)


def verify_baseline(baseline_dir: Path) -> dict:
    manifest_path = baseline_dir / "manifest.json"
    if not manifest_path.exists():
        raise BaselineIntegrityError(f"baseline manifest missing at {manifest_path}; run `make seed`")
    manifest = json.loads(manifest_path.read_text())
    for b in manifest["batches"]:
        f = baseline_dir / "landing" / b["source"] / f"{b['batch_id']}.parquet"
        if not f.exists() or file_hash(f) != b["sha256"]:
            raise BaselineIntegrityError(f"baseline batch {b['batch_id']} is missing or has been modified")
    return manifest


def contract_for(source: str) -> Contract:
    return get_contract(source)
