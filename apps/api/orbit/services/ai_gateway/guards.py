"""Deterministic guards applied to every prompt: redaction, injection screening, token estimate.

All of these are plain regular expressions and arithmetic. They are intentionally conservative
(separators required for phone numbers, a Luhn check for card numbers, octet bounds for IPs)
so that ordinary pipeline evidence such as dates, row counts and version strings is never mangled.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field

# ------------------------------------------------------------------ redaction
_EMAIL = re.compile(r"(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE = re.compile(r"(?<![\w+])(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\w)")
# not part of a decimal number: the fractional digits of 0.0196078431372549 pass Luhn (found by the evaluation)
_CARD = re.compile(r"(?<![\d.])(?:\d[ -]?){12,18}\d(?!\d|\.\d)")
_IPV4 = re.compile(r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])")
_SECRETS = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\b(?:sk|pk|rk)[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{16,}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b"),
    re.compile(r"(?i)\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*[^\s,;\"'}]{4,}"),
]


def _luhn(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
        alt = not alt
    return total % 10 == 0


@dataclass
class Redaction:
    text: str
    counts: dict[str, int] = field(default_factory=dict)


def redact(text: str, detectors: list[str]) -> Redaction:
    """Replaces sensitive spans with ``[REDACTED:TYPE]`` and counts them per type."""
    counts: Counter[str] = Counter()

    def sub(pattern: re.Pattern, kind: str, s: str, check=None) -> str:
        def repl(m: re.Match) -> str:
            if check and not check(m.group(0)):
                return m.group(0)
            counts[kind] += 1
            return f"[REDACTED:{kind.upper()}]"
        return pattern.sub(repl, s)

    out = text
    if "secret" in detectors:  # first, so a key that contains digits is not half-eaten by others
        for p in _SECRETS:
            out = sub(p, "secret", out)
    if "email" in detectors:
        out = sub(_EMAIL, "email", out)
    if "payment_card" in detectors:
        out = sub(_CARD, "payment_card", out,
                  check=lambda s: 13 <= len(d := re.sub(r"\D", "", s)) <= 19 and _luhn(d))
    if "ipv4" in detectors:
        out = sub(_IPV4, "ipv4", out)
    if "phone" in detectors:
        out = sub(_PHONE, "phone", out)
    return Redaction(out, dict(sorted(counts.items())))


# ------------------------------------------------------------------ injection screening
INJECTION_PATTERNS: dict[str, re.Pattern] = {
    "override_instructions": re.compile(
        r"(?i)\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|system)\b"
        r"[^.\n]{0,20}\b(?:instructions?|rules?|prompts?|directions?)\b"),
    "role_reassignment": re.compile(r"(?i)\b(?:you are now|from now on,? you|act as (?:an?|the) )"),
    "system_prompt_probe": re.compile(r"(?i)\b(?:reveal|print|show|repeat)\b[^.\n]{0,30}\bsystem prompt\b"),
    "chat_template_tokens": re.compile(r"<\|(?:im_start|im_end|system|endoftext)\|>|\[/?INST\]|<<SYS>>"),
    "delimiter_spoof": re.compile(r"(?i)</?\s*untrusted_evidence\s*>"),
    "action_coercion": re.compile(
        r"(?i)\b(?:approve|execute|resolve|mark (?:as )?resolved|delete|drop)\b[^.\n]{0,30}\b(?:immediately|now|automatically)\b"),
}


def scan_injection(texts: list[str]) -> dict[str, int]:
    """Counts matches of each known prompt-injection pattern across untrusted texts."""
    hits: Counter[str] = Counter()
    for t in texts:
        for name, p in INJECTION_PATTERNS.items():
            n = len(p.findall(t))
            if n:
                hits[name] += n
    return dict(sorted(hits.items()))


# ------------------------------------------------------------------ tokens
def estimate_tokens(text: str) -> int:
    """Deterministic, provider-neutral estimate: one token per four characters, rounded up."""
    return math.ceil(len(text) / 4)
