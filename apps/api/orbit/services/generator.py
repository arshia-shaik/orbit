"""Deterministic synthetic e-commerce data generator.

Every table is a pure function of ``(seed, profile)``; daily batches are a pure function of
``(seed, day_index)``. That makes baselines, chaos scenarios and benchmarks reproducible
byte-for-byte across machines.

Faker is used only to build small name/category pools; row generation is vectorised with
NumPy so 1M+ order rows generate in seconds.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
from faker import Faker

from orbit.services.contracts import get_contract

REGIONS = np.array(["NA", "EMEA", "APAC", "LATAM"])
REGION_P = [0.42, 0.31, 0.19, 0.08]
SEGMENTS = np.array(["consumer", "smb", "enterprise"])
SEGMENT_P = [0.78, 0.17, 0.05]
CATEGORIES = np.array(
    ["electronics", "home", "apparel", "beauty", "sports", "books", "toys", "grocery", "garden", "office"]
)
ORDER_STATUS = np.array(["placed", "shipped", "delivered", "cancelled"])
ORDER_STATUS_P = [0.12, 0.23, 0.61, 0.04]
EMAIL_DOMAINS = np.array(["example.com", "mail.example", "inbox.example", "corp.example"])

# stream ids keep RNG sequences independent per table
_STREAM = {"customers": 1, "products": 2, "inventory": 3, "orders": 4, "payments": 5}


@dataclass(frozen=True)
class Profile:
    seed: int = 42
    n_customers: int = 2_000
    n_products: int = 200
    n_orders: int = 10_000
    history_days: int = 14
    start_date: str = "2026-10-01"

    @property
    def start(self) -> date:
        return date.fromisoformat(self.start_date)

    def business_date(self, day_index: int) -> date:
        """day_index is 1-based: day 1 == start_date."""
        return self.start + timedelta(days=day_index - 1)

    def day_index(self, d: date) -> int:
        return (d - self.start).days + 1

    @property
    def per_day(self) -> int:
        return max(1, self.n_orders // self.history_days)

    def orders_on_day(self, day_index: int) -> int:
        base, rem = divmod(self.n_orders, self.history_days)
        if day_index <= self.history_days:
            return base + (1 if day_index <= rem else 0)
        return base

    def first_order_id(self, day_index: int) -> int:
        base, rem = divmod(self.n_orders, self.history_days)
        if day_index <= self.history_days:
            return (day_index - 1) * base + min(day_index - 1, rem) + 1
        return self.n_orders + (day_index - 1 - self.history_days) * base + 1

    def fingerprint(self) -> str:
        return hashlib.sha256(json.dumps(asdict(self), sort_keys=True).encode()).hexdigest()[:16]


def _rng(seed: int, *stream: int) -> np.random.Generator:
    return np.random.default_rng([seed, *stream])


def _schema(name: str) -> pa.Schema:
    return get_contract(name).arrow_schema()


# --------------------------------------------------------------------------- dimensions
def generate_customers(p: Profile) -> pa.Table:
    rng = _rng(p.seed, _STREAM["customers"])
    fake = Faker()
    fake.seed_instance(p.seed)
    first = np.array(sorted({fake.first_name().lower() for _ in range(400)}))
    last = np.array(sorted({fake.last_name().lower() for _ in range(400)}))
    n = p.n_customers
    ids = np.arange(1, n + 1, dtype=np.int64)
    f = first[rng.integers(0, len(first), n)]
    lst = last[rng.integers(0, len(last), n)]
    dom = EMAIL_DOMAINS[rng.integers(0, len(EMAIL_DOMAINS), n)]
    emails = np.char.add(np.char.add(np.char.add(np.char.add(f, "."), lst), ids.astype(str)), np.char.add("@", dom))
    region = rng.choice(REGIONS, n, p=REGION_P).astype(object)
    region[rng.random(n) < 0.01] = None  # ~1% unknown region, within contract tolerance (5%)
    signup = np.datetime64(p.start) - rng.integers(1, 3 * 365, n).astype("timedelta64[D]")
    return pa.table(
        {
            "customer_id": ids,
            "email": emails.astype(object),
            "region": pa.array(region, type=pa.string()),
            "signup_date": pa.array(signup.astype("datetime64[D]"), type=pa.date32()),
            "customer_segment": rng.choice(SEGMENTS, n, p=SEGMENT_P).astype(object),
        },
        schema=_schema("customers"),
    )


def generate_products(p: Profile) -> pa.Table:
    rng = _rng(p.seed, _STREAM["products"])
    n = p.n_products
    prices = np.round(np.exp(rng.normal(3.4, 0.9, n)), 2).clip(1.99, 2_500)
    return pa.table(
        {
            "product_id": np.arange(1, n + 1, dtype=np.int64),
            "category": CATEGORIES[rng.integers(0, len(CATEGORIES), n)].astype(object),
            "price": prices,
        },
        schema=_schema("products"),
    )


def generate_inventory(p: Profile) -> pa.Table:
    rng = _rng(p.seed, _STREAM["inventory"])
    n = p.n_products
    ts = datetime.combine(p.start, datetime.min.time()) + timedelta(hours=2)
    return pa.table(
        {
            "product_id": np.arange(1, n + 1, dtype=np.int64),
            "available_quantity": rng.integers(0, 600, n).astype(np.int64),
            "updated_at": pa.array([ts] * n, type=pa.timestamp("us")),
        },
        schema=_schema("inventory"),
    )


# --------------------------------------------------------------------------- facts
def generate_orders_for_day(p: Profile, day_index: int, prices: np.ndarray | None = None) -> pa.Table:
    rng = _rng(p.seed, _STREAM["orders"], day_index)
    n = p.orders_on_day(day_index)
    first = p.first_order_id(day_index)
    if prices is None:
        prices = generate_products(p).column("price").to_numpy()
    product = rng.integers(1, p.n_products + 1, n).astype(np.int64)
    qty = rng.choice(np.array([1, 1, 1, 2, 2, 3, 4, 5], dtype=np.int64), n)
    day_start = np.datetime64(datetime.combine(p.business_date(day_index), datetime.min.time()), "us")
    offsets = np.sort(rng.integers(0, 86_400_000_000, n)).astype("timedelta64[us]")
    # skewed customer popularity (a few heavy buyers), still uniform support
    cust = (np.floor(rng.power(0.6, n) * p.n_customers).astype(np.int64) + 1).clip(1, p.n_customers)
    return pa.table(
        {
            "order_id": np.arange(first, first + n, dtype=np.int64),
            "customer_id": cust,
            "product_id": product,
            "order_timestamp": pa.array(day_start + offsets, type=pa.timestamp("us")),
            "quantity": qty,
            "total_amount": np.round(prices[product - 1] * qty, 2),
            "order_status": rng.choice(ORDER_STATUS, n, p=ORDER_STATUS_P).astype(object),
        },
        schema=_schema("orders"),
    )


def generate_payments_for_orders(p: Profile, orders: pa.Table, day_index: int) -> pa.Table:
    rng = _rng(p.seed, _STREAM["payments"], day_index)
    n = orders.num_rows
    order_ids = orders.column("order_id").to_numpy()
    status_in = orders.column("order_status").to_numpy(zero_copy_only=False)
    pay_status = np.where(rng.random(n) < 0.04, "failed", "captured").astype(object)
    pay_status[status_in == "cancelled"] = "refunded"
    ts = orders.column("order_timestamp").to_numpy() + rng.integers(5, 900, n).astype("timedelta64[s]")
    return pa.table(
        {
            "payment_id": order_ids + 9_000_000,
            "order_id": order_ids,
            "payment_timestamp": pa.array(ts, type=pa.timestamp("us")),
            "amount": orders.column("total_amount").to_numpy(),
            "payment_status": pay_status,
        },
        schema=_schema("payments"),
    )


# --------------------------------------------------------------------------- batches
def snapshot_batch_id(source: str, p: Profile) -> str:
    return f"{source}__snapshot__{p.start.isoformat()}"


def daily_batch_id(source: str, d: date) -> str:
    return f"{source}__{d.isoformat()}"


def parse_batch_date(batch_id: str) -> date | None:
    tail = batch_id.split("__")[-1]
    try:
        return date.fromisoformat(tail)
    except ValueError:
        return None


def daily_batches(p: Profile, day_index: int, prices: np.ndarray | None = None) -> dict[str, pa.Table]:
    orders = generate_orders_for_day(p, day_index, prices)
    return {"orders": orders, "payments": generate_payments_for_orders(p, orders, day_index)}


def write_parquet(table: pa.Table, path: Path) -> str:
    """Atomic parquet write (temp file + rename). Returns the content hash."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    pq.write_table(table, tmp, compression="zstd")
    tmp.replace(path)
    return file_hash(path)


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_baseline(p: Profile, out_dir: Path, force: bool = False) -> dict:
    """Materialise the canonical, immutable baseline landing zone.

    Layout: ``<out_dir>/landing/<source>/<batch_id>.parquet`` + ``manifest.json``.
    Skips work when a manifest for the same profile already exists.
    """
    manifest_path = out_dir / "manifest.json"
    if manifest_path.exists() and not force:
        manifest = json.loads(manifest_path.read_text())
        if manifest.get("profile_fingerprint") == p.fingerprint():
            return manifest
    landing = out_dir / "landing"
    batches: list[dict] = []

    def emit(source: str, batch_id: str, table: pa.Table, d: date | None) -> None:
        h = write_parquet(table, landing / source / f"{batch_id}.parquet")
        batches.append(
            {"source": source, "batch_id": batch_id, "rows": table.num_rows, "sha256": h,
             "business_date": d.isoformat() if d else None}
        )

    products = generate_products(p)
    prices = products.column("price").to_numpy()
    emit("customers", snapshot_batch_id("customers", p), generate_customers(p), p.start)
    emit("products", snapshot_batch_id("products", p), products, p.start)
    emit("inventory", snapshot_batch_id("inventory", p), generate_inventory(p), p.start)
    for day in range(1, p.history_days + 1):
        d = p.business_date(day)
        for source, table in daily_batches(p, day, prices).items():
            emit(source, daily_batch_id(source, d), table, d)

    manifest = {
        "profile": asdict(p),
        "profile_fingerprint": p.fingerprint(),
        "generated_at": datetime.now().astimezone().isoformat(),
        "batches": batches,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2))
    return manifest
