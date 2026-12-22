"""Measures how reliably Yahoo answers from wherever this runs."""
import json
import sys
import time

import yfinance as yf

TICKERS = ["AAPL", "MSFT", "JPM", "XOM", "JNJ", "PG", "CAT", "NEE", "SPY", "^VIX3M"]
ok, bad, detail = 0, 0, {}


def attempt(name, fn):
    global ok, bad
    try:
        result = fn()
        if result is None or len(result) == 0:
            raise ValueError("empty")
        ok += 1
        return result
    except Exception as exc:
        bad += 1
        print(f"FAIL {name}: {type(exc).__name__}: {str(exc)[:160]}")
        return None


start = time.time()
for symbol in TICKERS:
    t = yf.Ticker(symbol)
    hist = attempt(f"{symbol} history", lambda: t.history(period="10y", auto_adjust=False))
    detail[symbol] = {"days": 0 if hist is None else len(hist)}
    if symbol.startswith("^"):
        continue
    expiries = attempt(f"{symbol} expiries", lambda: t.options) or []
    step = max(1, len(expiries) // 8)
    rows = quoted = 0
    for e in expiries[::step][:8]:
        chain = attempt(f"{symbol} chain {e}", lambda: t.option_chain(e).calls)
        if chain is not None:
            rows += len(chain)
            quoted += int(((chain.bid > 0) & (chain.ask > 0)).sum())
        time.sleep(0.3)
    info = attempt(f"{symbol} info", lambda: t.info) or {}
    news = attempt(f"{symbol} news", lambda: t.news) or []
    if symbol != "SPY":
        attempt(f"{symbol} calendar", lambda: t.calendar)
    detail[symbol].update(expiries=len(expiries), calls=rows, quoted=quoted,
                          eps=info.get("trailingEps"), news=len(news))

rate = ok / (ok + bad)
print(json.dumps(detail, indent=1))
print(f"RESULT ok={ok} bad={bad} rate={rate:.1%} seconds={time.time() - start:.0f}")
sys.exit(0 if rate >= 0.95 else 1)
