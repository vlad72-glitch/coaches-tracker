#!/usr/bin/env python3
"""Turn the raw Eversports pull of 17 Dec 2026 into eversports.json.

The raw file holds one token per class, as read from the public timetable
(https://www.eversports.nl/scl/win-and-swim) through Chrome on 17 Dec 2026:

    YYMMDDHHMM[/minutes]<class letter><trainer index>[x]

class letters: A Advanced, B Beginner, I Intermediate, Q Aquaphobia.
x means the class shows "Cancelled" on Eversports. Breaks (the daily
"Summer break" / "Winter holiday" notices) were pulled separately as ranges.

eversports.json uses the same compact token the in-app pull writes, so the app
reads both with one parser:

    YYMMDDHHMM[/minutes]c<class index>[t<trainer index>][x]

Later pulls come from tools/pull-eversports.js (the bookmarklet) and need no
script: they go straight into the app.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RAW = HERE / "eversports-raw-2026-12-17.txt"
OUT = HERE.parent / "eversports.json"

TRAINERS = [
    ["81fa507b-bf3f-42e3-a844-a33e1936b6a2", "Vlad"],
    ["631a24cd-e8b6-41ed-8c5b-00964f9f456f", "David"],
    ["c48ed617-136f-4f90-ab08-5d643b9506cf", "Melina"],
    ["9d33c710-33ba-47da-96ab-40f337387ce4", "Giulia"],
    ["a6fea605-100f-4227-8d81-ce46e2d519d2", "Anahi"],
    ["5af89338-7d6f-4be0-9722-71f4a4c86607", "Kesler"],
    ["7ae2c923-c718-4da1-9f33-83be842774bb", "Mobina"],
]
CLASSES = [
    ["67488", "Advanced Class"],
    ["78674", "Beginner Lesson"],
    ["102219", "Intermediate Lesson"],
    ["116555", "Aquaphobia Class"],
]
LETTER = {"A": 0, "B": 1, "I": 2, "Q": 3}
BREAKS = [
    ["2026-07-06", "2026-08-31", "Summer break - lessons resume 3 Sept"],
    ["2026-12-22", "2027-01-03", "Winter holiday - lessons resume 4 Jan"],
]
TOKEN = re.compile(r"^(\d{10})(?:/(\d+))?([ABIQ])(\d)(x?)$")


def main() -> int:
    tokens = RAW.read_text().split()
    out = []
    for t in tokens:
        m = TOKEN.match(t)
        if not m:
            print("bad token:", t, file=sys.stderr)
            return 1
        stamp, minutes, letter, trainer, cancelled = m.groups()
        out.append(
            stamp
            + (f"/{minutes}" if minutes else "")
            + f"c{LETTER[letter]}t{trainer}"
            + cancelled
        )
    doc = {
        "v": 1,
        "source": "https://www.eversports.nl/scl/win-and-swim",
        "pulledAt": "2026-12-17T17:00:00+01:00",
        "from": "2026-01-05",
        "to": "2027-07-04",
        "trainers": TRAINERS,
        "classes": CLASSES,
        "breaks": BREAKS,
        "s": " ".join(out),
    }
    OUT.write_text(json.dumps(doc, indent=1) + "\n")
    print(f"wrote {OUT.name}: {len(out)} classes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
