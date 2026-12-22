"""Runs the tests exactly as fixed in PROTOCOL.md and writes config/research.json."""
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
D = [json.loads(p.read_text()) for p in sorted((ROOT / "research/data").glob("*.json"))]
D = [d for d in D if len(d["dates"]) > 300]
adj = pd.DataFrame({d["symbol"]: pd.Series(d["adj"], index=d["dates"]) for d in D}).sort_index()
# Trade on days most stocks trade, so a foreign holiday or a bad row cannot create a date.
adj = adj[adj.notna().sum(axis=1) > 0.6 * adj.notna().sum(axis=1).rolling(20, min_periods=1).max()]
ret = adj.pct_change(fill_method=None)
market = ret.mean(axis=1)
sector = pd.Series({d["symbol"]: d["sector"] for d in D})
close = pd.DataFrame({d["symbol"]: pd.Series(d["close"], index=d["dates"]) for d in D}).reindex(adj.index)
C = close.to_numpy()  # what a buyer actually paid, for earnings yields
P, R, M, days = adj.to_numpy(), ret.to_numpy(), market.to_numpy(), np.array(adj.index)
N = len(days)


def reactions():
    """Per stock: (index of the first close after the report, size of the reaction in daily volatilities)."""
    out = []
    for j, d in enumerate(D):
        mine = []
        for e in d["earnings"]:
            date, hour = e.split(" ")
            i = int(np.searchsorted(days, date))
            if i >= N:
                continue
            # Evening reports react the next session; morning ones the same day.
            if days[i] == date and int(hour) >= 12:
                i += 1
            before, after = i - 1, i + 1  # close before the report to the close the day after the reaction starts
            if before < 60 or after >= N:
                continue
            vol = np.nanstd(R[before - 60:before, j])
            r = P[after, j] / P[before, j] - 1 - ((1 + M[before + 1]) * (1 + M[after]) - 1)
            if vol > 0 and np.isfinite(r):
                mine.append((after, r / vol))
        out.append(mine)
    return out


REACT = reactions()


def sector_relative(i):
    x = P[i - 21] / P[i - 252] - 1
    out = np.full(len(D), np.nan)
    for s in sector.dropna().unique():
        idx = np.where((sector == s).to_numpy() & np.isfinite(x))[0]
        if len(idx) >= 5:
            out[idx] = x[idx] - x[idx].mean()
    return out


def drift(i):
    out = np.full(len(D), np.nan)
    today = pd.Timestamp(days[i])
    for j, mine in enumerate(REACT):
        known = [(k, z) for k, z in mine if k <= i]
        if known and 2 <= (today - pd.Timestamp(days[known[-1][0]])).days <= 60:
            out[j] = known[-1][1]
    return out


def high(i):
    w = P[i - 251:i + 1]
    ok = np.isfinite(w).all(axis=0)
    return np.where(ok, P[i] / np.nanmax(np.where(ok, w, 1), axis=0), np.nan)


def market_adjusted(i):
    out = np.full(len(D), np.nan)
    m = M[i - 251:i - 20]
    for j in range(len(D)):
        r = R[i - 251:i - 20, j]
        if not np.isfinite(r).all():
            continue
        beta = np.cov(r, m)[0, 1] / m.var(ddof=1)
        rest = r - beta * m
        out[j] = rest.sum() / rest.std() if rest.std() > 0 else np.nan
    return out


def ic(score, i, hold):
    """Rank correlation of the score at close i with the return from close i+1 to i+1+hold."""
    y = P[i + 1 + hold] / P[i + 1] - 1
    ok = np.isfinite(score) & np.isfinite(y)
    if ok.sum() < 50:
        return None
    return float(np.corrcoef(pd.Series(score[ok]).rank(), pd.Series(y[ok]).rank())[0, 1]), int(ok.sum())


def summarize(xs):
    a = np.array([x[0] for x in xs])
    t = a.mean() / (a.std(ddof=1) / np.sqrt(len(a))) if len(a) > 2 else float("nan")
    return {"mean": round(float(a.mean()), 4), "t": round(float(t), 2), "dates": len(a), "stocks": round(float(np.mean([x[1] for x in xs])))}


def run(fn, hold, lo, hi):
    start = next(i for i in range(N) if days[i] >= f"{lo}-01-01")
    picks = [i for i in range(max(start, 252), N - hold - 1, hold) if days[i] < f"{hi + 1}-01-01"]
    return summarize([x for x in (ic(fn(i), i, hold) for i in picks) if x])


def value(i):
    out, today = np.full(len(D), np.nan), pd.Timestamp(days[i])
    for j, d in enumerate(D):
        if d["foreign"]:
            continue
        known = [(pd.Timestamp(a), e) for a, e in d["eps"] if pd.Timestamp(a) + pd.Timedelta(days=90) <= today]
        if len(known) < 2:
            continue
        yields = []
        for when, e in known:
            k = np.searchsorted(days, str((when + pd.Timedelta(days=90)).date()))
            if k < N and np.isfinite(C[k, j]):
                yields.append(e / C[k, j])
        if len(yields) == len(known):
            out[j] = known[-1][1] / C[i, j] - np.mean(yields[:-1])
    return out


NAMES = {"sector": ("Against its sector", sector_relative), "drift": ("After earnings surprises", drift),
         "high": ("Near its 52-week high", high), "adjusted": ("Adjusted for the market", market_adjusted)}
out = {"stocks": len(D), "from": "2017-01-01", "to": str(days[-1]), "momentum": [], "winner": None}
for key, (label, fn) in NAMES.items():
    first = run(fn, 15, 2017, 2022)
    row = {"id": key, "label": label, "first": first, "second": None, "passed": False}
    if first["mean"] > 0 and first["t"] > 2.5:
        row["second"] = run(fn, 15, 2023, 2026)
        row["passed"] = row["second"]["mean"] > 0
    out["momentum"].append(row)
won = [r for r in out["momentum"] if r["passed"]]
out["winner"] = max(won, key=lambda r: r["first"]["t"])["id"] if won else None
v = run(value, 63, 2017, 2026)
out["value"] = {**v, "passed": v["mean"] > 0 and v["t"] > 2.5}
(ROOT / "config/research.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
print(json.dumps(out, indent=1))
