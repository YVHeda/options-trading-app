"""Narrows the universe to large, profitable, dividend-paying companies: writes research/screen.json.

Raw Yahoo pulls are cached in research/data/screen/ (not committed). Delete that folder, or pass
--refresh, to pull again. Rules run in order and each company records the first one it fails.
Pass --apply to put the survivors on the site's list; funds and stocks added by hand are not touched.
"""
import json
import sys
import time
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from statistics import median

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collector"))
from universe import FILE as UNIVERSE, dump  # noqa: E402

import yfinance as yf

MIN_MARKET_CAP = 75e9       # US dollars, strictly above
MIN_PROFITABLE_QUARTERS = 4
QUARTERS_WINDOW = 8         # latest reported quarters
MIN_YIELD = 0.02            # trailing 12-month dividends / close, on any day in the window
YIELD_WINDOW_DAYS = 730
MAX_SECTOR_SHARE = 0.30     # by number of companies
SPECIAL_MULTIPLE = 1.75     # a payment this far above its neighbours, with no yearly repeat, is one-off
# Payments, or parts of one, to leave out that amounts alone do not reveal (checked against company releases).
LEAVE_OUT = {
    "BABA": {"2024-06-13": 0.66, "2025-06-12": 0.95},  # one-time extraordinary dividends
    "HDB": {"2025-07-25": 2.5},                        # special interim dividend, in rupees after the bonus issue
    "HSBC": {"2024-05-09": 1.05},                      # special dividend from the sale of HSBC Canada
    "NGG": {"2024-05-31": 3.506},                      # Yahoo error: the real payment is 2.494 a week later
}
# Yahoo stopped recording dividends on these US lines, or never did: use the home listing's yield instead.
HOME_LISTING = {"TM": "7203.T", "MUFG": "8306.T", "SMFG": "8316.T", "MFG": "8411.T", "SONY": "6758.T",
                "TAK": "4502.T", "HMC": "7267.T", "NMR": "8604.T", "HDB": "HDFCBANK.NS", "SKHY": "000660.KS"}
REMARKS = {
    "PGR": "passes only through its yearly variable dividend (counted because it recurs, but the amount swings widely)",
    "SAP": "passes by a hair on the US line; its home listing in euros peaked at 1.95%",
}
SCREENER_FLOOR = 10e9       # its own cap counts one share class only, so search lower, then test the full cap
PAUSE = 0.25
MAX_REFUSALS = 8            # in a row, then stop

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "research/data/screen"
OUT = ROOT / "research/screen.json"

refusals = 0


def ask(label, fn):
    """Calls Yahoo with retries. Returns (value, error)."""
    global refusals
    error = None
    for attempt in range(3):
        time.sleep(PAUSE if attempt == 0 else 4 ** attempt)
        try:
            value = fn()
            refusals = 0
            return value, None
        except Exception as exc:
            error = f"{type(exc).__name__}: {str(exc)[:100]}"
    refusals += 1
    print("FAIL", label, error, flush=True)
    if refusals >= MAX_REFUSALS:
        sys.exit("Yahoo refused too many requests in a row; run again later to resume")
    return None, error


def cached(name, build):
    path = RAW / f"{name}.json"
    if path.exists() and "--refresh" not in sys.argv:
        return json.loads(path.read_text(encoding="utf-8"))
    data = build()
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


def large_companies():
    """Every US-quoted equity Yahoo puts above the cap, without over-the-counter lines."""
    query = yf.EquityQuery("and", [yf.EquityQuery("eq", ["region", "us"]),
                                   yf.EquityQuery("gt", ["intradaymarketcap", SCREENER_FLOOR])])
    quotes = []
    while True:
        page, error = ask("screener", lambda: yf.screen(query, size=250, offset=len(quotes),
                                                        sortField="intradaymarketcap", sortAsc=False))
        if error:
            sys.exit("the screener failed, so the list of large companies would be incomplete")
        quotes += page["quotes"]
        if not page["quotes"] or len(quotes) >= page["total"]:
            break
    return [{"symbol": q["symbol"], "name": q.get("longName") or q.get("shortName"), "marketCap": q.get("marketCap"),
             "volume": q.get("averageDailyVolume3Month", 0)}
            for q in quotes
            if not q["fullExchangeName"].startswith("OTC") and (q.get("marketCap") or 0) > MIN_MARKET_CAP]


def starting_list():
    """Every company screened last time, so one that failed gets another look."""
    return list(json.loads(OUT.read_text(encoding="utf-8"))["companies"])


def price_history(t):
    h = t.history(start=(date.today() - timedelta(days=1600)).isoformat(), auto_adjust=False)
    h = h[h["Close"].notna()]
    days = [d.strftime("%Y-%m-%d") for d in h.index]
    return {"currency": t.history_metadata.get("currency"),
            "close": dict(zip(days, map(float, h["Close"]))),
            "dividends": {d: float(v) for d, v in zip(days, h["Dividends"]) if v > 0},
            "splits": {d: float(v) for d, v in zip(days, h["Stock Splits"]) if v > 0}}


def pull_home(listing):
    value, error = ask(listing, lambda: price_history(yf.Ticker(listing)))
    if error:
        sys.exit(f"no dividend history for {listing}; run again later")
    return value


def pull(symbol):
    t = yf.Ticker(symbol)
    errors = {}

    def get(key, fn, empty):
        value, error = ask(f"{symbol} {key}", fn)
        if error:
            errors[key] = error
        return empty if value is None else value

    def net_income(frame):
        if not len(frame) or "Net Income" not in frame.index:
            return {}
        return {d.strftime("%Y-%m-%d"): float(v) for d, v in frame.loc["Net Income"].dropna().items()}

    def reported_eps():
        frame = t.get_earnings_dates(limit=20)
        if frame is None:
            return {}
        return {d.strftime("%Y-%m-%d"): float(v) for d, v in frame["Reported EPS"].dropna().items()}

    info = get("info", lambda: t.info, {})
    info.pop("companyOfficers", None)
    return {"asOf": date.today().isoformat(), "info": info,
            "quarterly": get("quarterly", lambda: net_income(t.quarterly_income_stmt), {}),
            "annual": get("annual", lambda: net_income(t.income_stmt), {}),
            "eps": get("eps", reported_eps, {}),
            "history": get("history", lambda: price_history(t), {}),
            "options": list(get("options", lambda: t.options, [])),
            "errors": errors}


def days_between(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def profitable_quarters(raw):
    """(profitable, checked, note) over the latest reported quarters; statements win over reported EPS."""
    today = raw["asOf"]
    recent = 365 * 2 + 100  # eight quarters, plus the lag before the latest is reported
    ends = sorted(d for d in raw["quarterly"] if days_between(d, today) <= recent)
    halves = len(ends) > 1 and min(days_between(a, b) for a, b in zip(ends, ends[1:])) > 150
    periods = [(d, raw["quarterly"][d] > 0, 2 if halves else 1) for d in ends]
    from_eps = 0
    # A report belongs to the quarter that ended up to about three months earlier.
    for d, eps in raw["eps"].items():
        if halves or days_between(d, today) > recent - 60:
            continue
        end = (date.fromisoformat(d) - timedelta(days=30)).isoformat()
        if all(abs(days_between(p[0], end)) > 60 for p in periods):
            periods.append((end, eps > 0, 1))
            from_eps += 1
    periods.sort(reverse=True)
    good = checked = 0
    for _, profit, weight in periods:
        if checked < QUARTERS_WINDOW:
            checked += weight
            good += weight * profit
    notes = []
    if halves:
        notes.append("half-yearly reporter, each half counted as two quarters")
    if from_eps:
        notes.append(f"{from_eps} quarters judged on reported EPS")
    # A profitable year has at least one profitable half, so two such years prove four quarters.
    years = sorted((d for d in raw["annual"] if days_between(d, today) <= recent + 90), reverse=True)[:2]
    if good < MIN_PROFITABLE_QUARTERS and checked < QUARTERS_WINDOW and len(years) == 2:
        proven = sum(2 for d in years if raw["annual"][d] > 0)
        if proven >= max(good, MIN_PROFITABLE_QUARTERS) or not checked:
            good, checked = proven, 8
            notes.append("quarterly figures incomplete, judged on the last two full years (at least this many)")
    return good, checked, notes


def one_off(dividends):
    """Payments far above their neighbours that are neither a new level nor a yearly habit."""
    def outsized(d):
        near = [v for k, v in dividends.items() if k != d and abs(days_between(k, d)) <= 400]
        return bool(near) and dividends[d] > SPECIAL_MULTIPLE * median(near)

    def recurs(d):
        for k, v in dividends.items():
            gap = abs(days_between(k, d))
            if k != d and gap <= 450 and v >= 0.75 * dividends[d]:
                return True
            if 300 <= gap <= 450 and v >= 0.25 * dividends[d] and outsized(k):
                return True
        return False

    return {d: v for d, v in dividends.items() if outsized(d) and not recurs(d)}


def yields(history, dividends):
    """{day: trailing 12-month yield} over the window."""
    last = max(history["close"])
    out = {}
    for day, close in history["close"].items():
        if days_between(day, last) > YIELD_WINDOW_DAYS:
            continue
        paid = sorted(d for d in dividends if 0 <= days_between(d, day) < 365)
        # An ex-date a few days earlier than last year's would count the same payment twice.
        if len(paid) > 1 and days_between(paid[0], paid[-1]) > 345:
            paid = paid[1:]
        out[day] = sum(dividends[d] for d in paid) / close
    return out


def measure(symbol, raw, home=None):
    info, history = raw["info"], home or raw["history"]
    good, checked, notes = profitable_quarters(raw)
    row = {"name": info.get("longName") or info.get("shortName"), "sector": info.get("sector"),
           "marketCap": info.get("marketCap"), "profitableQuarters": good if checked else None,
           "quartersChecked": checked, "maxYield2y": None, "yieldNow": None, "failed": None}
    if info.get("currency") not in (None, "USD"):
        notes.append(f"quoted in {info['currency']}")
        row["marketCap"] = None
    if history.get("close"):
        dividends = history["dividends"]
        specials = one_off(dividends) | LEAVE_OUT.get(symbol, {})
        kept = {d: v - specials.get(d, 0) for d, v in dividends.items() if v - specials.get(d, 0) > 1e-3}
        regular, everything = yields(history, kept), yields(history, dividends)
        last = max(regular)
        row["maxYield2y"] = round(max(regular.values()), 5)
        row["yieldNow"] = round(regular[last], 5)
        if home:
            notes.append(f"yield measured on the home listing {HOME_LISTING[symbol]}, because Yahoo lacks recent dividends for the US line")
        shown = [d for d in specials if days_between(d, last) < YIELD_WINDOW_DAYS + 365]
        if shown:
            notes.append("payments left out: " + ", ".join(f"{specials[d]:.4g} on {d}" for d in shown))
        if max(everything.values()) >= MIN_YIELD > row["maxYield2y"]:
            notes.append(f"reaches {max(everything.values()):.1%} only with one-off dividends")
        rate = info.get("dividendRate")
        paid = regular[last] * history["close"][last]
        if not home and rate and paid and not 0.6 < paid / rate < 1.6:
            notes.append(f"dividends paid {paid:.2f} differ from Yahoo's stated rate {rate:.2f}")
    if symbol in REMARKS:
        notes.append(REMARKS[symbol])
    row["note"] = "; ".join(notes)
    return row


def first_failure(row, raw):
    cap, sure = row["marketCap"], row["profitableQuarters"]
    if cap is None:
        return "unknown"
    if cap <= MIN_MARKET_CAP:
        return "size"
    if sure is None:
        return "unknown"
    if sure < MIN_PROFITABLE_QUARTERS:
        # Too few quarters to rule it out, unless the ones missing could not rescue it.
        young = len(raw["history"].get("close", {})) < 500
        if row["quartersChecked"] - sure > QUARTERS_WINDOW - MIN_PROFITABLE_QUARTERS or row["quartersChecked"] >= QUARTERS_WINDOW or young:
            return "profit"
        return "unknown"
    if row["maxYield2y"] is None:
        return "unknown"
    if row["maxYield2y"] < MIN_YIELD:
        return "dividend"
    if not row["sector"]:
        return "unknown"
    return None


def cap_sectors(companies):
    """Drops the smallest company of an over-weight sector until none is over."""
    left = [s for s, c in companies.items() if c["failed"] is None]
    while left:
        counts = Counter(companies[s]["sector"] for s in left)
        sector, n = counts.most_common(1)[0]
        if n / len(left) <= MAX_SECTOR_SHARE:
            break
        smallest = min((s for s in left if companies[s]["sector"] == sector), key=lambda s: companies[s]["marketCap"])
        companies[smallest]["failed"] = "sector"
        left.remove(smallest)


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    ours = cached("_ours", starting_list)
    large = cached("_large", large_companies)
    raws = {}
    symbols = list(dict.fromkeys(ours + [q["symbol"] for q in large]))
    for i, s in enumerate(symbols):
        raws[s] = cached(s, lambda: pull(s))
        if i % 25 == 0:
            print(i, "of", len(symbols), s, flush=True)

    homes = {s: cached(f"_home_{s}", lambda: pull_home(h)) for s, h in HOME_LISTING.items() if s in raws}
    companies = {s: measure(s, raws[s], homes.get(s)) for s in symbols}
    # One line per company: the most traded share class.
    best = {}
    for s in symbols:
        volume = raws[s]["info"].get("averageVolume") or 0
        name = companies[s]["name"] or s
        if name not in best or volume > best[name][0]:
            best[name] = (volume, s)
    keep = {s for _, s in best.values()}
    for s in set(symbols) - keep:
        print("duplicate share class left out:", s, companies.pop(s)["name"])

    for s, row in companies.items():
        row["failed"] = first_failure(row, raws[s])
        if s not in ours:
            row["note"] = "; ".join(filter(None, ["not in our list", row["note"]]))
    for s, row in companies.items():
        if row["failed"] is None and not raws[s]["options"]:
            row["failed"] = "unknown" if "options" in raws[s]["errors"] else "options"
    cap_sectors(companies)

    ordered = dict(sorted(companies.items(), key=lambda kv: -(kv[1]["marketCap"] or 0)))
    selected = [s for s, c in ordered.items() if c["failed"] is None]
    OUT.write_text(json.dumps({
        "asOf": max(r["asOf"] for r in raws.values()),
        "rules": {"minMarketCap": MIN_MARKET_CAP, "minProfitableQuarters": MIN_PROFITABLE_QUARTERS,
                  "quartersWindow": QUARTERS_WINDOW, "minYield": MIN_YIELD, "yieldWindowDays": YIELD_WINDOW_DAYS,
                  "maxSectorShare": MAX_SECTOR_SHARE, "needsOptions": True},
        "selected": selected, "companies": ordered}, indent=1, ensure_ascii=False), encoding="utf-8")
    if "--apply" in sys.argv:
        config = json.loads(UNIVERSE.read_text(encoding="utf-8"))
        config["screened"] = [s for s in selected if s not in config["added"]]
        UNIVERSE.write_text(dump(config), encoding="utf-8", newline="\n")
    print("screened", len(ordered), Counter(c["failed"] for c in ordered.values()))
    for sector, n in Counter(ordered[s]["sector"] for s in selected).most_common():
        print(f"{n:3} {n / len(selected):.1%} {sector}: " + " ".join(s for s in selected if ordered[s]["sector"] == sector))


if __name__ == "__main__":
    main()
