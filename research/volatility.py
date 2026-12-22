"""Does the model's reason for buying options hold up? Writes config/volatility_test.json.

The model buys options when recent movement is well above what they imply. Yahoo has no past option chains, but it has
Cboe's VIX-type indexes, which are real implied volatility for these funds and stocks. For each date 15 trading days
apart this compares implied variance with the variance that followed. Run once, after the full stock list showed that
every suggested trade was of this kind; unlike the momentum tests, the rule was not committed beforehand.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import yfinance as yf

PAIRS = {"SPY": "^VIX", "QQQ": "^VXN", "DIA": "^VXD", "AAPL": "^VXAPL", "AMZN": "^VXAZN", "GOOGL": "^VXGOG", "GS": "^VXGS", "IBM": "^VXIBM"}
FUNDS = ("SPY", "QQQ", "DIA")
parts = []
for symbol, index in PAIRS.items():
    p, v = yf.Ticker(symbol).history(period="max").Close, yf.Ticker(index).history(period="max").Close / 100
    for s in (p, v):
        s.index = s.index.strftime("%Y-%m-%d")
    r = np.log(p).diff()
    # The same short-horizon blend as realizedForecast() in signals.ts.
    recent = np.sqrt((0.5 * (r**2).ewm(alpha=0.06).mean() + 0.5 * r.rolling(252).var()) * 252)
    after = np.sqrt((r**2).rolling(15).mean().shift(-15) * 252)
    d = pd.DataFrame({"iv": v, "recent": recent, "after": after}).dropna().iloc[::15]
    parts.append(d.assign(symbol=symbol, cheap=d.iv / d.recent - 1 < -0.1, gain=(d.after**2 - d.iv**2) / d.iv**2))
A = pd.concat(parts)


def stats(x):
    by = x.gain.groupby(level=0).mean()  # stocks on one date share the same market, so count dates
    return {"cases": len(x), "dates": len(by), "won": round(float((x.gain > 0).mean()), 3), "average": round(float(x.gain.mean()), 3),
            "t": round(float(by.mean() / (by.std() / len(by) ** 0.5)), 1)}


fund = A.symbol.isin(FUNDS)
out = {"symbols": list(PAIRS), "from": A.index.min(), "to": A.index.max(),
       "cheap": {"all": stats(A[A.cheap]), "funds": stats(A[A.cheap & fund]), "stocks": stats(A[A.cheap & ~fund])},
       "always": stats(A)}
path = Path(__file__).resolve().parent.parent / "config/volatility_test.json"
path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
print(json.dumps(out, indent=1))
