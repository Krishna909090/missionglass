"""What happens to content before it leaves the process: plain copies, redaction and limits.

The patterns are those of packages/event-protocol/src/core.ts. Both are tested against the same
cases, in packages/event-protocol/test/redaction-cases.json.
"""

from __future__ import annotations

import dataclasses
import json
import math
import re
from collections.abc import Mapping
from datetime import date, datetime, time
from decimal import Decimal
from enum import Enum
from numbers import Integral, Real
from pathlib import PurePath
from typing import Any
from uuid import UUID

GOAL_LENGTH = 4_000
MESSAGE_LENGTH = 16_000
ERROR_LENGTH = 2_000
SHORT_TEXT = 256
TOOL_PAYLOAD_BYTES = 16_384
MAX_DEPTH = 12

# JavaScript reads \b, \d and \w as ASCII, so these do too.
_A = re.ASCII
_SECRETS: list[tuple[str, re.Pattern[str]]] = [
    (
        "private-key",
        re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", _A
        ),
    ),
    ("missionglass-key", re.compile(r"\b(?:mgk|ark)_[A-Za-z0-9_-]{20,}", _A)),
    ("api-key", re.compile(r"\bsk-[A-Za-z0-9_-]{16,}", _A)),
    (
        "github-token",
        re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})", _A),
    ),
    ("aws-key", re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b", _A)),
    ("google-key", re.compile(r"\bAIza[A-Za-z0-9_-]{30,}", _A)),
    ("slack-token", re.compile(r"\bxox[abeoprs]-[A-Za-z0-9-]{10,}", _A)),
    (
        "jwt",
        re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}", _A),
    ),
]
_BEARER = re.compile(r"\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{12,}=*", _A | re.I)
_URL_CREDENTIALS = re.compile(
    r"\b([a-z][a-z0-9+.-]{1,20}://)[^\s/:@]{1,256}:[^\s/@]{1,256}@", _A | re.I
)
_ASSIGNMENT = re.compile(
    r"\b((?:[A-Za-z0-9]{1,40}[_-]){0,4}(?:password|passwd|secret|api[_-]?key|access[_-]?key"
    r"|auth[_-]?token|access[_-]?token|token))([\"']?\s*[:=]\s*[\"']?)([^\s\"',;}\]]{6,})",
    _A | re.I,
)
_SENSITIVE_KEY = re.compile(
    r"(?:.*[_-])?(?:password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key"
    r"|authorization|cookie|set-cookie|token|credentials?)",
    _A | re.I,
)
_SENSITIVE_CAMEL_KEY = re.compile(
    r"(?:Password|Secret|ApiKey|AccessKey|PrivateKey|Token|Credentials?)\Z", _A
)
_CREDENTIAL = "[REDACTED:credential]"


def redact_text(text: str) -> tuple[str, int]:
    """Replaces recognisable secrets. Returns the text and how many were replaced."""
    count = 0
    for label, pattern in _SECRETS:
        text, found = pattern.subn(f"[REDACTED:{label}]", text)
        count += found
    text, found = _BEARER.subn(rf"\1 {_CREDENTIAL}", text)
    count += found
    text, found = _URL_CREDENTIALS.subn(rf"\1{_CREDENTIAL}@", text)
    count += found

    assigned = 0

    def assignment(match: re.Match[str]) -> str:
        nonlocal assigned
        if match[3].startswith("[REDACTED"):
            return match[0]
        assigned += 1
        return f"{match[1]}{match[2]}{_CREDENTIAL}"

    text = _ASSIGNMENT.sub(assignment, text)
    return text, count + assigned


def redact_value(value: Any, depth: int = 0) -> tuple[Any, int]:
    """Redacts every string inside a plain value, and whole texts under sensitive keys."""
    if isinstance(value, str):
        return redact_text(value)
    if not isinstance(value, (dict, list)):
        return value, 0
    if depth >= MAX_DEPTH:
        return "[TRUNCATED:depth]", 0
    count = 0
    if isinstance(value, list):
        items = []
        for item in value:
            clean, found = redact_value(item, depth + 1)
            items.append(clean)
            count += found
        return items, count
    result: dict[str, Any] = {}
    for key, item in value.items():
        sensitive = _SENSITIVE_KEY.fullmatch(key) or _SENSITIVE_CAMEL_KEY.search(key)
        if sensitive and isinstance(item, str) and item:
            result[key] = _CREDENTIAL
            count += 1
        else:
            result[key], found = redact_value(item, depth + 1)
            count += found
    return result, count


def plain(value: Any) -> tuple[Any, bool]:
    """Copies a value as JSON data, so later changes to it do not alter the recorded event.

    Objects that are not data are named by their type and never printed, because their text could
    hold anything. The second result tells whether the copy is complete, without such names.
    """
    unknown: list[str] = []
    try:
        return _plain(value, (), unknown), not unknown
    except Exception:
        return "[NOT SERIALISABLE]", False


def _plain(value: Any, parents: tuple[int, ...], unknown: list[str]) -> Any:
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, Enum):
        return _plain(value.value, parents, unknown)
    if isinstance(value, (str, Decimal, UUID, PurePath)):
        return str(value)
    if isinstance(value, Integral):
        return int(value)
    if isinstance(value, Real):
        # JSON has no NaN or infinity, and one of them would spoil the whole request.
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if id(value) in parents:
        raise ValueError("refers to itself")
    if len(parents) > 100:
        raise ValueError("nested too deeply")
    inside = (*parents, id(value))
    if isinstance(value, Mapping):
        return {str(key): _plain(item, inside, unknown) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item, inside, unknown) for item in value]
    if isinstance(value, (set, frozenset)):
        # Sets have no order, but equal sets should look equal.
        return sorted((_plain(item, inside, unknown) for item in value), key=json.dumps)
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {
            field.name: _plain(getattr(value, field.name), inside, unknown)
            for field in dataclasses.fields(value)
        }
    # Pydantic models, which many agent frameworks use.
    dump = getattr(value, "model_dump", None)
    if callable(dump) and not isinstance(value, type):
        return _plain(dump(), inside, unknown)
    size = f"{len(value)} " if isinstance(value, (bytes, bytearray)) else ""
    unknown.append(type(value).__name__)
    return f"[{size}{type(value).__name__}]"


def fingerprint_text(value: Any) -> str:
    """Case, spacing and key order do not matter for telling whether two contents are equal."""
    text = value if isinstance(value, str) else json.dumps(value, sort_keys=True)
    return " ".join(text.lower().split())


def json_bytes(value: Any) -> int:
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return len(text.encode("utf-8", "surrogatepass"))


def cut(text: str, length: int) -> str:
    """Shortens a text to a length counted as the app counts it, where most emoji count double."""
    if len(text) * 2 <= length:
        return text
    encoded = text.encode("utf-16-le", "surrogatepass")
    if len(encoded) <= length * 2:
        return text
    return encoded[: length * 2].decode("utf-16-le", "ignore")
