"""Rebuilds the once-a-day list in config/universe.json: the largest US-listed companies, by Yahoo's screener.

Usage: python build_universe.py [--size 500]. Your own "tickers" list is never changed.
"""
import argparse
import json
from pathlib import Path

import yfinance as yf
from yfinance import EquityQuery as Q

FILE = Path(__file__).resolve().parent.parent / "config/universe.json"
FUNDS = ["SPY", "QQQ", "IWM", "DIA", "XLF", "XLE", "XLK", "XLV", "XLP", "XLU", "XLI", "XLY", "GLD", "TLT"]


def choose(quotes, core, room):
    """Largest companies first. Skips preferred shares and keeps one share class per company."""
    best = {}
    for q in quotes:
        s = q["symbol"]
        if q.get("quoteType") != "EQUITY" or "-P" in s or q.get("averageDailyVolume3Month", 0) < 500_000:
            continue
        name = q.get("longName") or s
        old = best.get(name)
        # A class you already track wins; otherwise the more heavily traded one.
        rank = (s in core, q["averageDailyVolume3Month"])
        if not old or rank > old[0]:
            best[name] = (rank, s, q.get("marketCap") or 0)
    order = sorted(best.values(), key=lambda x: -x[2])
    return [s for _, s, _ in order if s not in core][:room]


def dump(config):
    def rows(xs):
        return "[\n" + ",\n".join("    " + ", ".join(f'"{x}"' for x in xs[i:i + 12]) for i in range(0, len(xs), 12)) + "\n  ]"
    return '{\n  "tickers": ' + rows(config["tickers"]) + ',\n  "daily": ' + rows(config["daily"]) + "\n}\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--size", type=int, default=500)
    a = ap.parse_args()
    q = Q("and", [Q("eq", ["region", "us"]), Q("is-in", ["exchange", "NMS", "NYQ"]), Q("gte", ["intradaymarketcap", 1e10])])
    quotes = []
    for offset in range(0, 1500, 250):
        page = yf.screen(q, offset=offset, size=250, sortField="intradaymarketcap", sortAsc=False)["quotes"]
        quotes += page
        if len(page) < 240:
            break
    config = json.loads(FILE.read_text(encoding="utf-8"))
    core = set(config["tickers"])
    config["daily"] = choose(quotes, core, a.size - len(core)) + [f for f in FUNDS if f not in core]
    FILE.write_text(dump(config), encoding="utf-8", newline="\n")
    print(f"{len(core)} refreshed often, {len(config['daily'])} once a day")


if __name__ == "__main__":
    main()
