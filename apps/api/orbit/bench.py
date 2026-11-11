"""Benchmark suite — measures real timings on this machine and writes docs/benchmarks.md.

    uv run python -m orbit.bench --sizes 10000,100000,1000000

Every number in the report is measured by this script at run time; nothing is hard-coded.
Runs in an isolated temp directory and never touches the dev database or sandbox.
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import statistics
import sys
import tempfile
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa

from orbit.config import REPO_ROOT, configure


def timed(fn: Callable[[], object], repeat: int = 3) -> tuple[float, object]:
    """Median wall-clock seconds over ``repeat`` runs (first result returned)."""
    times, result = [], None
    for i in range(repeat):
        t0 = time.perf_counter()
        r = fn()
        times.append(time.perf_counter() - t0)
        if i == 0:
            result = r
    return statistics.median(times), result


def machine() -> dict[str, str]:
    mem = "unknown"
    try:
        if sys.platform == "win32":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]
            st = MEMORYSTATUSEX()
            st.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st))
            mem = f"{st.ullTotalPhys / 2**30:.1f} GiB"
        else:
            mem = f"{os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES') / 2**30:.1f} GiB"
    except Exception:  # noqa: BLE001 — informational only
        pass
    return {
        "OS": f"{platform.system()} {platform.release()} ({platform.machine()})",
        "CPU": platform.processor() or platform.machine(),
        "Logical cores": str(os.cpu_count()),
        "Memory": mem,
        "Python": platform.python_version(),
        "DuckDB": duckdb.__version__,
        "PyArrow": pa.__version__,
    }


def run(sizes: list[int], out: Path) -> str:
    tmp = Path(tempfile.mkdtemp(prefix="orbit-bench-"))
    try:
        configure(data_dir=tmp, ollama_enabled=False, run_jobs_inline=True)
        from orbit.services.catalog import TRANSFORM_BY_ID
        from orbit.services.contracts import get_contract
        from orbit.services.generator import (
            Profile,
            generate_customers,
            generate_orders_for_day,
            generate_products,
        )
        from orbit.services.lineage import Graph
        from orbit.services.pipelines import audit_batch
        from orbit.services.workspace import Workspace

        rows_out: list[dict] = []
        for n in sizes:
            p = Profile(n_customers=max(2_000, n // 5), n_products=200, n_orders=n, history_days=1)
            ws = Workspace(tmp / f"ws-{n}")
            t_gen, orders = timed(lambda p=p: generate_orders_for_day(p, 1), repeat=1)
            ws.publish("customers", "c", generate_customers(p))
            ws.publish("products", "p", generate_products(p))
            c = get_contract("orders")

            # contract audit on a clean batch (all 13 batch checks incl. FK + cross-batch uniqueness)
            t_audit, (outs, _) = timed(lambda o=orders, ws=ws, c=c: audit_batch(ws, c, o, "bench"))
            assert all(o.passed for o in outs), [o.message for o in outs if not o.passed]

            # publish + transformation (revenue_mart over N orders)
            ws.publish("orders", "bench", orders)
            ws.publish("payments", "x", pa.table({"payment_id": pa.array([], pa.int64()), "order_id": pa.array([], pa.int64()),
                                                  "payment_timestamp": pa.array([], pa.timestamp("us")),
                                                  "amount": pa.array([], pa.float64()), "payment_status": pa.array([], pa.string())}))
            sql = (REPO_ROOT / "pipelines/transformations" / TRANSFORM_BY_ID["build_revenue_mart"].sql_file).read_text()

            def transform(ws=ws, sql=sql):
                con = duckdb.connect()
                ws.register_clean_views(con)
                r = con.execute(sql).fetchall()
                con.close()
                return len(r)

            t_tx, _ = timed(transform)

            # detection: same batch with 3% duplicates → audit must fail the uniqueness check
            rng = np.random.default_rng(1)
            dup = orders.take(pa.array(rng.choice(orders.num_rows, max(1, orders.num_rows * 3 // 100), replace=False)))
            faulty = pa.concat_tables([orders, dup])
            ws.batch_file("clean", "orders", "bench").unlink()
            t_detect, (fouts, _) = timed(lambda f=faulty, ws=ws, c=c: audit_batch(ws, c, f, "bench"))
            assert any(o.check_type == "UNIQUE" and not o.passed for o in fouts)

            # remediation validation (dedupe template on the faulty batch, isolated)
            from orbit.models import RemediationPlan
            from orbit.services.remediation import _apply_template

            plan = RemediationPlan(template="DEDUPLICATE", params={})

            def dedupe(f=faulty, ws=ws, c=c, plan=plan, n=n):
                con = duckdb.connect()
                con.register("batch", f)
                ws.register_clean_views(con, exclude_batch=("orders", "bench"))
                cand, _, acct = _apply_template(con, c, plan, set())
                con.close()
                assert acct["balanced"] and cand.num_rows == n
                return acct

            t_rem, _ = timed(dedupe)
            rows_out.append({"n": n, "gen": t_gen, "audit": t_audit, "tx": t_tx, "detect": t_detect, "rem": t_rem})
            print(f"n={n:>9,}: audit {t_audit*1000:8.0f} ms  transform {t_tx*1000:7.0f} ms  remediation {t_rem*1000:7.0f} ms")

        # lineage traversal: the real 23-node platform graph and a synthetic 5,000-node DAG
        from orbit.services.catalog import TRANSFORMS

        edges = [(f"{s}_source", f"{s}_raw") for s in ("customers", "products", "inventory", "orders", "payments")]
        edges += [(f"{s}_raw", f"{s}_clean") for s in ("customers", "products", "inventory", "orders", "payments")]
        for t in TRANSFORMS:
            edges += [(i, t.pipeline_id) for i in t.inputs] + [(t.pipeline_id, t.output)]
        g = Graph.from_edges([], edges)
        t_small, _ = timed(lambda: g.downstream("orders_raw"), repeat=200)
        rng = np.random.default_rng(7)
        big_edges = [(f"n{i}", f"n{j}") for j in range(1, 5000) for i in rng.choice(j, size=min(j, 2), replace=False)]
        bg = Graph.from_edges([], big_edges)
        t_big, reach = timed(lambda: bg.downstream("n0"), repeat=20)

        # end-to-end detection latency through the real orchestrator (default 10k profile)
        lat = e2e_detection_latency(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    m = machine()
    lines = [
        "# Benchmarks",
        "",
        f"_Generated by `python -m orbit.bench` on {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}. "
        "Every figure below was measured on the machine listed; re-run the command to reproduce on yours._",
        "",
        "## Machine",
        "",
        "| | |", "|---|---|",
        *[f"| {k} | {v} |" for k, v in m.items()],
        "",
        "## Data plane (median of 3 runs, single process, wall clock)",
        "",
        "| Orders in batch | Contract audit (13 checks) | Records/s audited | Detection on faulty batch | revenue_mart transform | Dedupe validation (isolated) |",
        "|---:|---:|---:|---:|---:|---:|",
        *[f"| {r['n']:,} | {r['audit']*1000:,.0f} ms | {r['n']/r['audit']:,.0f} | {r['detect']*1000:,.0f} ms | "
          f"{r['tx']*1000:,.0f} ms | {r['rem']*1000:,.0f} ms |" for r in rows_out],
        "",
        "* **Contract audit** = schema, uniqueness (in-batch and against published data), not-null, accepted-values, range "
        "and foreign-key checks executed in DuckDB over an Arrow batch.",
        "* **Detection on faulty batch** = the same audit on the batch with 3% duplicated rows (the uniqueness check must fail).",
        "* **Dedupe validation** = the DEDUPLICATE remediation template run on an isolated copy, including row accounting.",
        "",
        "## Lineage traversal (BFS with shortest paths)",
        "",
        "| Graph | Nodes | Reachable from root | Median time |",
        "|---|---:|---:|---:|",
        f"| ORBIT platform graph | {len(g.nodes)} | {len(g.downstream('orders_raw'))} | {t_small*1e6:,.1f} µs |",
        f"| Synthetic DAG | {len(bg.nodes):,} | {len(reach):,} | {t_big*1000:,.1f} ms |",
        "",
        "## End-to-end detection latency",
        "",
        "Time from a faulty batch landing in the sandbox to its incident being persisted, measured by the platform itself "
        "(`incidents.detection_latency_ms`) through the full orchestrator with the default 10,000-order profile:",
        "",
        f"* scenarios: {', '.join(lat['scenarios'])}",
        f"* median **{statistics.median(lat['values']):,.0f} ms**, min {min(lat['values']):,.0f} ms, max {max(lat['values']):,.0f} ms "
        f"(n={len(lat['values'])})",
        "",
        "The latency includes ingesting every source that precedes the faulty one in the cycle; it is a single-process "
        "laptop measurement, not a production SLA.",
        "",
    ]
    out.write_text("\n".join(lines), encoding="utf-8")
    return "\n".join(lines)


def e2e_detection_latency(tmp: Path) -> dict:
    data = tmp / "e2e"
    configure(data_dir=data, ollama_enabled=False, run_jobs_inline=True)
    from orbit.cli import migrate
    from orbit.db import reset_engine, session_factory
    from orbit.models import Incident
    from orbit.services.orchestrator import reset_and_bootstrap
    from orbit.services.simulator import start_simulation

    reset_engine()
    migrate()
    vals, scen = [], []
    with session_factory()() as s:
        reset_and_bootstrap(s)
        for sc in ("duplicate_orders", "schema_drift", "broken_foreign_keys", "null_explosion", "duplicate_orders"):
            before = {i for (i,) in s.query(Incident.id)}
            start_simulation(s, sc, "medium", actor="system:bench", inline=True)
            s.expire_all()
            for inc in s.query(Incident).filter(Incident.id.notin_(before)):
                vals.append(inc.detection_latency_ms)
                scen.append(sc)
    reset_engine()
    return {"values": vals, "scenarios": sorted(set(scen))}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sizes", default="10000,100000,1000000")
    ap.add_argument("--out", default=str(REPO_ROOT / "docs" / "benchmarks.md"))
    a = ap.parse_args()
    print(run([int(x) for x in a.sizes.split(",")], Path(a.out)))


if __name__ == "__main__":
    main()
