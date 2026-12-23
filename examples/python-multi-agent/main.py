"""Three agents build and check a small function together, and Missionglass watches.

No model is called: each agent is ordinary code that makes its own decisions from the messages it
gets, so the example is free and gives the same result every time. The generated function is really
compiled and really tested.

    python main.py          the mission succeeds after one round of review
    python main.py --loop   the developer ignores the review, which triggers a loop alert
    python main.py --fast   without the pauses that make the live view easier to follow
"""

from __future__ import annotations

import sys
import time
from collections import deque
from pathlib import Path
from typing import Any, NamedTuple

from missionglass import Missionglass


class Message(NamedTuple):
    sender: str
    receiver: str
    text: str


CASES = {"Hello World": "hello-world", "  Trim me  ": "trim-me", "A  --  B": "a-b"}
FIRST_DRAFT = "def slugify(text):\n    return text.lower().replace(' ', '-')\n"
FIXED = (
    "import re\n\n"
    "def slugify(text):\n"
    "    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')\n"
)


class Team:
    def __init__(self, glass: Missionglass, *, loop: bool, pause: float) -> None:
        self.glass = glass
        self.loop = loop
        self.pause = pause
        self.inbox: deque[Message] = deque()
        self.code = ""
        self.reviews = 0
        self.approved = False

    def send(self, sender: str, receiver: str, text: str, *, handoff: bool = False) -> None:
        """The agents' real channel. Recording the message is one extra line."""
        self.inbox.append(Message(sender, receiver, text))
        (self.glass.handoff if handoff else self.glass.message)(sender, receiver, text)
        time.sleep(self.pause)

    def architect(self, message: Message) -> None:
        if message.sender == "user":
            self.send("architect", "developer", f"Write slugify(text). {message.text}", handoff=True)
        else:
            self.approved = message.text.startswith("Approved")

    def developer(self, message: Message) -> None:
        is_review = message.sender == "reviewer"
        details = {"file": "slugify.py", "revision": self.reviews}
        with self.glass.tool("developer", "write_code", input=details) as call:
            self.code = call.output = FIXED if is_review and not self.loop else FIRST_DRAFT
        time.sleep(self.pause)
        self.send("developer", "reviewer", "slugify is ready for review.", handoff=not is_review)

    def reviewer(self, _message: Message) -> None:
        self.reviews += 1
        details = {"cases": len(CASES), "review": self.reviews}
        with self.glass.tool("reviewer", "run_cases", input=details) as call:
            module: dict[str, Any] = {}
            exec(self.code, module)
            failed = [text for text, slug in CASES.items() if module["slugify"](text) != slug]
            call.output = failed
        time.sleep(self.pause)
        if not failed:
            self.send("reviewer", "architect", "Approved. Every case passes.")
        elif self.reviews >= 5:
            text = f"Rejected after {self.reviews} reviews with no change."
            self.send("reviewer", "architect", text)
        else:
            self.send("reviewer", "developer", f"Please fix these cases: {failed}")

    def run(self) -> str:
        goal = "Write a slugify function that handles spaces and punctuation."
        mission = self.glass.start_mission(goal, name="Slugify")
        agents = {
            "architect": (self.architect, "Plans the work and accepts the result"),
            "developer": (self.developer, "Writes the code"),
            "reviewer": (self.reviewer, "Runs the cases and asks for fixes"),
        }
        for agent, (_, role) in agents.items():
            self.glass.register_agent(
                agent, name=agent.capitalize(), role=role, framework="plain-python"
            )

        self.architect(Message("user", "architect", goal))
        while self.inbox:
            message = self.inbox.popleft()
            agents[message.receiver][0](message)

        if self.approved:
            for agent in agents:
                self.glass.complete_agent(agent)
            self.glass.complete_mission()
        else:
            self.glass.fail_mission("The reviewer rejected the final version")
        return mission


if __name__ == "__main__":
    settings = Path(__file__).with_name(".env")
    with Missionglass(
        env_file=settings if settings.exists() else None,
        capture_messages=True,
        capture_tool_inputs=True,
        capture_tool_outputs=True,
    ) as glass:
        print(f'Sending events to "{glass.ping()["projectName"]}"...')
        team = Team(glass, loop="--loop" in sys.argv, pause=0.06 if "--fast" in sys.argv else 0.4)
        mission_id = team.run()
    print(f"{'Approved' if team.approved else 'Rejected'}. Open {mission_id} in Missionglass.")
