"""Downloads the data for research/momentum.py into research/data (not committed)."""
import json
import sys
import time
from pathlib import Path

import yfinance as yf

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
from build_universe import FUNDS  # noqa: E402

OUT = ROOT / "research/data"
OUT.mkdir(exist_ok=True)
u = json.loads((ROOT / "config/universe.json").read_text(encoding="utf-8"))
for s in u["tickers"] + u["daily"]:
    if s in FUNDS or (OUT / f"{s}.json").exists():
        continue
    try:
        t = yf.Ticker(s)
        h = t.history(start="2015-10-01", auto_adjust=False)
        h = h[h["Adj Close"].notna()]
        info = t.info
        try:
            earnings = sorted({d.strftime("%Y-%m-%d %H") for d in t.get_earnings_dates(limit=60).index})
        except Exception:
            earnings = []
        try:
            eps = [[d.strftime("%Y-%m-%d"), float(v)] for d, v in t.income_stmt.loc["Diluted EPS"].dropna().sort_index().items()]
        except Exception:
            eps = []
        (OUT / f"{s}.json").write_text(json.dumps({
            "symbol": s, "sector": info.get("sector"), "foreign": info.get("financialCurrency") != info.get("currency"),
            "dates": [d.strftime("%Y-%m-%d") for d in h.index], "adj": [round(float(x), 5) for x in h["Adj Close"]],
            "close": [round(float(x), 5) for x in h["Close"]], "earnings": earnings, "eps": eps}))
    except Exception as exc:
        print("FAIL", s, type(exc).__name__, str(exc)[:80])
    time.sleep(0.2)
print("files", len(list(OUT.glob("*.json"))))
