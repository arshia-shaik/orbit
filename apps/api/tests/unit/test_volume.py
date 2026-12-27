"""Statistical volume check: pure arithmetic over a source's own history."""

from __future__ import annotations

from datetime import date, timedelta

from orbit.services.contracts import get_contract
from orbit.services.quality import volume_check


def _hist(values):
    d0 = date(2026, 10, 20)
    return [(d0 - timedelta(days=i + 1), v) for i, v in enumerate(values)]


C = None


def _c():
    return get_contract("orders")


def test_not_evaluated_until_min_history():
    o = volume_check(_c(), 100, _hist([714, 714, 715]))
    assert o.passed and o.details["evaluated"] is False and "3 of 5" in o.message


def test_near_constant_history_ignores_small_wobble():
    """MAD is 0 for synthetic data; the relative-change floor stops a 1-row change alarming."""
    o = volume_check(_c(), 712, _hist([714] * 13 + [715]))
    assert o.passed and o.details["mad"] == 0 and o.details["evaluated"]


def test_partial_export_is_flagged_as_a_drop():
    o = volume_check(_c(), 286, _hist([714] * 13 + [715]))
    assert not o.passed and o.details["direction"] == "drop"
    assert o.details["relative_change"] < -0.5 and o.details["robust_z"] < -3.5
    assert o.failed_rows == 428 and o.total_rows == 714  # missing keys vs median → failure ratio 0.6
    assert o.details["expected_low"] <= 714 <= o.details["expected_high"]


def test_spike_is_flagged():
    o = volume_check(_c(), 1100, _hist([700, 720, 690, 710, 705, 715, 698]))
    assert not o.passed and o.details["direction"] == "spike"


def test_noisy_history_needs_statistical_and_practical_significance():
    hist = _hist([500, 900, 650, 820, 560, 760, 880, 540])  # wide spread
    o = volume_check(_c(), 950, hist)  # +34% but within the noise → not anomalous
    assert o.passed and abs(o.details["robust_z"]) <= 3.5


def test_window_limits_history():
    hist = _hist([714] * 14 + [10_000] * 10)  # old outliers beyond the 14-day window are ignored
    o = volume_check(_c(), 714, hist)
    assert o.passed and len(o.details["history"]) == 14


def test_deterministic():
    h = _hist([714, 700, 730, 690, 720, 711])
    assert volume_check(_c(), 400, h).details == volume_check(_c(), 400, h).details
