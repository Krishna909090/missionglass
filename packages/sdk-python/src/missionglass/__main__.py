"""Checks the connection without sending an event: ``missionglass-check``."""

from __future__ import annotations

import sys
from pathlib import Path

from ._client import Missionglass, MissionglassError


def main() -> int:
    env_file = Path(".env")
    try:
        glass = Missionglass(env_file=env_file if env_file.is_file() else None)
        result = glass.ping()
    except MissionglassError as error:
        print(error, file=sys.stderr)
        return 1
    capture = result.get("capture", {})
    kept = {key: "kept" if capture.get(key) else "not kept" for key in _SETTINGS}
    print(f'Connected to "{result.get("projectName")}" ({glass.project_id}) at {glass.endpoint}.')
    print(
        "This project's capture settings: "
        + ", ".join(f"{label} {kept[key]}" for key, label in _SETTINGS.items())
        + "."
    )
    print("No event was sent.")
    return 0


_SETTINGS = {
    "messageContent": "messages",
    "toolInputs": "tool inputs",
    "toolOutputs": "tool outputs",
}

if __name__ == "__main__":
    sys.exit(main())
