"""Saves what the site knew about companies that are leaving the list, so the work is not lost.

Usage: python cache_left_out.py --site URL. Run it after research/screen.py and before publishing the new list.
Writes cache/left_out.json (committed; shown when someone looks one up) and cache/full/*.json.gz
(everything, including ten years of prices and option quotes; kept on this computer only).
"""
import argparse
import datetime as dt
import gzip
import json
from concurrent.futures import ThreadPoolExecutor

from fetch import ROOT, read_site
from universe import FILE, symbols

# Funds are outside the screen. These were swapped for the nearest Vanguard fund.
SWAPPED = {"SPY": "VOO", "QQQ": "VUG", "IWM": "VTWO", "DIA": "VTV", "XLF": "VFH", "XLE": "VDE", "XLK": "VGT", "XLV": "VHT",
           "XLP": "VDC", "XLU": "VPU", "XLI": "VIS", "XLY": "VCR", "TLT": "VGLT"}
KEEP = ("asOf", "price", "range80", "iv30", "volGap", "putCall", "marginOfSafety")


def why(c, rules):
    """One sentence for the site."""
    y = c.get("maxYield2y")
    return {
        "size": f"worth ${(c.get('marketCap') or 0) / 1e9:.0f}B, not above ${rules['minMarketCap'] / 1e9:.0f}B.",
        "profit": f"{c.get('profitableQuarters') or 'none'} of its last {c.get('quartersChecked')} reported quarters made a profit; the screen needs {rules['minProfitableQuarters']}.",
        "dividend": ("it paid no regular dividend in the past two years." if not y else
                     f"its dividend yield peaked at {y:.2%} in the past two years, below {rules['minYield']:.0%}."),
        "sector": f"it passed every other rule, but larger {c['sector']} companies already fill that sector's {rules['maxSectorShare']:.0%} share.",
        "options": "it has no US-listed options.",
    }.get(c["failed"], "Yahoo did not have enough data to check it.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", required=True, help="base URL of the published data")
    a = ap.parse_args()
    screen = json.loads((ROOT / "research/screen.json").read_text(encoding="utf-8"))
    listed = set(symbols(json.loads(FILE.read_text(encoding="utf-8"))))
    rows = {r["symbol"]: r for r in read_site(a.site, "summary.json")["rows"]}
    target = ROOT / "cache/left_out.json"
    out = json.loads(target.read_text(encoding="utf-8"))["companies"] if target.exists() else {}

    for s, c in screen["companies"].items():
        if s in listed:
            out.pop(s, None)
            continue
        r = rows.get(s)
        last = {k: r.get(k) for k in KEEP} if r else out.get(s, {}).get("last")
        out[s] = {"name": c["name"], "sector": c["sector"], "why": why(c, screen["rules"]), "last": last}

    for s, by in SWAPPED.items():
        if s in listed:
            out.pop(s, None)
        elif s in rows:
            out[s] = {"name": rows[s]["name"], "sector": "Fund", "why": f"it was replaced by {by}, the closest Vanguard fund.", "last": {k: rows[s].get(k) for k in KEEP}}

    def full(s):
        d = read_site(a.site, f"t/{s}.json")
        if not d:
            return None
        if out.get(s, {}).get("last"):
            out[s]["last"]["putCall"] = d["putCall"]["volume"]
        (ROOT / "cache/full").mkdir(parents=True, exist_ok=True)
        (ROOT / f"cache/full/{s}.json.gz").write_bytes(gzip.compress(json.dumps(d, separators=(",", ":")).encode()))
        return s

    leaving = [s for s in rows if s not in listed]
    with ThreadPoolExecutor(8) as pool:
        saved = [s for s in pool.map(full, leaving) if s]
    text = json.dumps({"saved": dt.date.today().isoformat(), "companies": dict(sorted(out.items()))}, indent=1, ensure_ascii=False)
    target.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"{len(out)} companies in {target.name}; full snapshots saved for {len(saved)} of {len(leaving)}")


if __name__ == "__main__":
    main()
