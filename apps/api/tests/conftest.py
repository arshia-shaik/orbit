"""Shared fixtures.

Tests run against an isolated temp data directory with a small deterministic profile
(fast), real Alembic migrations, a real SQLite database, real Parquet files and DuckDB.
Nothing is mocked except the LLM transport in LLM-specific tests.
"""

from __future__ import annotations

import shutil
from collections.abc import Iterator
from pathlib import Path

import pytest

from orbit.config import configure, get_settings
from orbit.db import reset_engine, session_factory

TEST_PROFILE = dict(seed=42, n_customers=300, n_products=40, n_orders=1_500, history_days=4,
                    start_date="2026-10-01")


@pytest.fixture(scope="session")
def data_root(tmp_path_factory) -> Path:
    return tmp_path_factory.mktemp("orbit-data")


def _configure(data_dir: Path, **extra) -> None:
    configure(data_dir=data_dir, ollama_enabled=False, run_jobs_inline=True, **TEST_PROFILE, **extra)
    reset_engine()


@pytest.fixture(scope="session")
def baseline(data_root: Path) -> Path:
    """Generate the baseline once per session; each test gets a copy."""
    from orbit.services.generator import build_baseline
    from orbit.services.orchestrator import profile

    _configure(data_root / "seed")
    build_baseline(profile(), get_settings().baseline_dir)
    return get_settings().baseline_dir


@pytest.fixture
def platform(tmp_path: Path, baseline: Path) -> Iterator[Path]:
    """A migrated database + sandbox bootstrapped with healthy history."""
    data_dir = tmp_path / "data"
    shutil.copytree(baseline, data_dir / "baseline")
    _configure(data_dir)
    from orbit.cli import migrate
    from orbit.services.orchestrator import reset_and_bootstrap

    migrate()
    with session_factory()() as s:
        reset_and_bootstrap(s, actor="user:test")
    yield data_dir
    reset_engine()


@pytest.fixture
def session(platform):
    s = session_factory()()
    yield s
    s.close()


@pytest.fixture
def client(platform):
    from fastapi.testclient import TestClient

    from orbit.main import create_app

    with TestClient(create_app()) as c:
        yield c


def simulate(session, scenario: str, intensity: str = "medium") -> dict:
    from orbit.models import SimulationRun
    from orbit.services.simulator import start_simulation

    sim_id = start_simulation(session, scenario, intensity, actor="user:test", inline=True)
    session.expire_all()
    sim = session.get(SimulationRun, sim_id)
    assert sim.status == "COMPLETED", sim.error_message
    return sim.result
