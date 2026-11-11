"""Environment-driven configuration.

Every setting can be overridden with an ``ORBIT_`` prefixed environment variable
(see ``.env.example`` at the repository root).
"""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ORBIT_", env_file=(REPO_ROOT / ".env"), extra="ignore")

    env: str = "development"
    database_url: str = ""  # defaults to sqlite file under data_dir
    data_dir: Path = REPO_ROOT / "data"
    pipelines_dir: Path = REPO_ROOT / "pipelines"

    # Synthetic data profile (deterministic)
    seed: int = 42
    n_customers: int = 2_000
    n_products: int = 200
    n_orders: int = 10_000
    history_days: int = 14
    start_date: str = "2026-10-01"

    # AI investigator
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.1:8b"
    ollama_enabled: bool = True
    ollama_timeout_s: float = 60.0

    # Safety / deployment
    read_only: bool = False  # public showcase mode: every mutating endpoint returns 403
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    run_jobs_inline: bool = False  # tests run simulations synchronously
    max_run_retries: int = 2

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        return f"sqlite:///{(self.data_dir / 'orbit.db').as_posix()}"

    @property
    def baseline_dir(self) -> Path:
        return self.data_dir / "baseline"

    @property
    def sandbox_dir(self) -> Path:
        return self.data_dir / "workspaces" / "sandbox"

    @property
    def contracts_dir(self) -> Path:
        return self.pipelines_dir / "contracts"

    @property
    def transformations_dir(self) -> Path:
        return self.pipelines_dir / "transformations"


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings


def configure(**overrides) -> Settings:
    """Replace the process-wide settings (used by tests and the CLI)."""
    global _settings
    _settings = Settings(**overrides)
    return _settings
