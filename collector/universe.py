"""The list of stocks the site follows, in three parts so each can change without touching the others.

screened: companies that pass research/screen.py. Rewritten when the screen is rerun.
funds:    index funds, kept outside the screen.
added:    anything requested on the site. Never screened and never removed by a rerun.
"""
import json
from pathlib import Path

FILE = Path(__file__).resolve().parent.parent / "config/universe.json"
PARTS = ("screened", "funds", "added")


def symbols(config):
    return list(dict.fromkeys(s for part in PARTS for s in config[part]))


def dump(config):
    def rows(xs):
        lines = ["    " + ", ".join(f'"{x}"' for x in xs[i:i + 12]) for i in range(0, len(xs), 12)]
        return "[\n" + ",\n".join(lines) + "\n  ]" if xs else "[]"
    return "{\n" + ",\n".join(f'  "{p}": {rows(config[p])}' for p in PARTS) + "\n}\n"
