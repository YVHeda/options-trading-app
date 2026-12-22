"""Pure helpers that decide what is usable. No network access here."""
import datetime as dt
import math
import re

TARGET_DTE = [14, 21, 30, 45, 60, 90, 120, 180, 270, 365, 540, 720]


def num(value, digits=6):
    """Finite float or None. Yahoo mixes None, NaN, inf and strings."""
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return round(f, digits) if math.isfinite(f) else None


def pick_expiries(expiries, today, keep=()):
    """Nearest listed expiry to each target age, plus any we must keep."""
    dated = [(e, (dt.date.fromisoformat(e) - today).days) for e in expiries]
    dated = [(e, d) for e, d in dated if d >= 7]
    if not dated:
        return []
    longest = max(d for _, d in dated)
    chosen = {min(dated, key=lambda x: abs(x[1] - t))[0] for t in TARGET_DTE if t <= longest + 30}
    chosen |= {e for e in keep if e in expiries}
    return sorted(chosen)


def clean_side(rows, spot, keep_strikes=()):
    """Compact [strike, bid, ask, volume, open interest], usable quotes only."""
    out = []
    for r in rows:
        k, bid, ask = num(r.get("strike")), num(r.get("bid")), num(r.get("ask"))
        if not k or not ask or ask <= 0 or bid is None or bid < 0 or bid > ask:
            continue
        if not (0.55 * spot <= k <= 1.6 * spot) and k not in keep_strikes:
            continue
        out.append([k, bid, ask, int(num(r.get("volume")) or 0), int(num(r.get("openInterest")) or 0)])
    return sorted(out)


def chain_ok(chain, spot):
    """A chain is live only if near-the-money contracts have real two-sided quotes."""
    near = [r for e in chain for side in ("c", "p") for r in e[side] if abs(r[0] / spot - 1) < 0.1]
    if len(near) < 12:
        return False
    return sum(1 for r in near if r[1] > 0) / len(near) >= 0.6


def put_call(totals):
    """Volume and open-interest ratios from {'cv','pv','co','po'} totals."""
    return {
        "volume": round(totals["pv"] / totals["cv"], 3) if totals["cv"] else None,
        "openInterest": round(totals["po"] / totals["co"], 3) if totals["co"] else None,
    }


SUFFIX = re.compile(
    r"\b(inc|incorporated|corp|corporation|company|co|plc|ltd|group|holdings?|class [a-z]|the|"
    r"platforms|international|systems)\b\.?", re.I)


def is_relevant(symbol, name, title):
    """Yahoo's feed includes stories about other companies; keep those naming this one."""
    if re.search(rf"(?<![A-Za-z]){re.escape(symbol)}(?![A-Za-z])", title) and len(symbol) > 2:
        return True
    if re.search(rf"[(:$]\s?{re.escape(symbol)}\b", title):
        return True
    core = SUFFIX.sub(" ", re.sub(r"\.com\b|[.,&']", " ", name)).split()
    return bool(core) and re.search(rf"\b{re.escape(core[0])}\b", title, re.I) is not None


def prices_ok(closes):
    return len(closes) >= 260 and all(c and c > 0 for c in closes)
