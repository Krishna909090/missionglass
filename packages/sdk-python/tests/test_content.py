from __future__ import annotations

import dataclasses
import json
import math
import time
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any

import pytest

from missionglass import _content as content

# Shared with the tests of the protocol, so both languages replace the same secrets.
CASES = json.loads(
    (Path(__file__).parents[2] / "event-protocol/test/redaction-cases.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_redacts_like_the_app(case: dict[str, Any]) -> None:
    assert content.redact_value(case["input"]) == (case["output"], case["count"])


def test_redaction_stays_fast_on_hostile_input() -> None:
    started = time.perf_counter()
    for seed in ("a", "a.", "token_", "http://", "-----BEGIN PRIVATE KEY-----", "a://b:"):
        content.redact_text((seed * content.MESSAGE_LENGTH)[: content.MESSAGE_LENGTH])
    assert time.perf_counter() - started < 2


@dataclasses.dataclass
class Point:
    x: int
    y: float


class Colour(Enum):
    RED = "red"


class Model:
    """Has the method that Pydantic models have."""

    def model_dump(self) -> dict[str, Any]:
        return {"name": "m", "when": datetime(2026, 1, 1, tzinfo=timezone.utc)}


class Client:
    def __repr__(self) -> str:
        return "Client(password)"


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ({"a": (1, None, True)}, {"a": [1, None, True]}),
        ({1: Path("a")}, {"1": "a"}),
        ({"b", "a"}, ["a", "b"]),
        ([math.nan, math.inf, 1.5], [None, None, 1.5]),
        (Point(1, 2.5), {"x": 1, "y": 2.5}),
        (Colour.RED, "red"),
        (Model(), {"name": "m", "when": "2026-01-01T00:00:00+00:00"}),
    ],
)
def test_copies_data(value: Any, expected: Any) -> None:
    assert content.plain(value) == (expected, True)


def test_only_names_objects_that_are_not_data() -> None:
    assert content.plain({"c": Client(), "b": b"abc"}) == (
        {"c": "[Client]", "b": "[3 bytes]"},
        False,
    )
    loop: list[Any] = []
    loop.append(loop)
    assert content.plain(loop) == ("[NOT SERIALISABLE]", False)


def test_counts_length_like_the_app() -> None:
    assert content.cut("abcd", 3) == "abc"
    assert content.cut("a😀b", 4) == "a😀b"
    # Half an emoji is not a character.
    assert content.cut("a😀b", 2) == "a"


def test_fingerprints_ignore_case_spacing_and_key_order() -> None:
    assert content.fingerprint_text(" Fix  THIS ") == content.fingerprint_text("fix this")
    assert content.fingerprint_text({"a": 1, "b": 2}) == content.fingerprint_text({"b": 2, "a": 1})
