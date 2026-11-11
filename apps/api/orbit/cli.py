"""ORBIT command line: ``python -m orbit.cli <command>``.

Commands
    migrate      apply Alembic migrations
    seed         generate the deterministic baseline dataset (idempotent)
    reset        migrate + seed + restore sandbox + replay healthy history
    ensure       migrate, and reset only if the sandbox has never been initialised (container entrypoint)
    simulate     run a Chaos Lab scenario synchronously, e.g. ``simulate duplicate_orders medium``
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config

from orbit.config import get_settings
from orbit.logging_setup import configure_logging


def migrate() -> None:
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "migrations"))
    cfg.attributes["configure_logger"] = False
    get_settings().data_dir.mkdir(parents=True, exist_ok=True)
    command.upgrade(cfg, "head")


def main(argv: list[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(prog="orbit")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    sub.add_parser("seed")
    sub.add_parser("reset")
    sub.add_parser("ensure")
    sim = sub.add_parser("simulate")
    sim.add_argument("scenario")
    sim.add_argument("intensity", nargs="?", default="medium")
    args = parser.parse_args(argv)

    from orbit.db import session_scope
    from orbit.services.generator import build_baseline
    from orbit.services.orchestrator import profile, reset_and_bootstrap

    if args.cmd == "migrate":
        migrate()
    elif args.cmd == "seed":
        m = build_baseline(profile(), get_settings().baseline_dir)
        print(f"baseline ready: {len(m['batches'])} batches, fingerprint {m['profile_fingerprint']}")
    elif args.cmd == "reset":
        migrate()
        with session_scope() as s:
            print(json.dumps(reset_and_bootstrap(s, actor="user:cli"), indent=2))
    elif args.cmd == "ensure":
        migrate()
        from orbit.services.orchestrator import workspace_state

        with session_scope() as s:
            if workspace_state(s) is None:
                print(json.dumps(reset_and_bootstrap(s, actor="system:bootstrap"), indent=2))
            else:
                print("sandbox already initialised; nothing to do")
    elif args.cmd == "simulate":
        from orbit.services.simulator import start_simulation

        with session_scope() as s:
            sim_id = start_simulation(s, args.scenario, args.intensity, actor="user:cli", inline=True)
        from orbit.db import session_factory
        from orbit.models import SimulationRun

        with session_factory()() as s:
            print(json.dumps(s.get(SimulationRun, sim_id).result, indent=2, default=str))
    logging.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
