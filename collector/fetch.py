"""Collects Yahoo data into JSON for the site. Collects only; trading math lives in web/src/engine.

Usage: python fetch.py --out DIR [--history DIR] [--previous URL] [--all | --new] [--only AAPL,JPM] [--no-sentiment]

Stocks that left the list while the site still has a paper trade open in them are kept, unlisted, until it
closes. They are fetched with --all and otherwise carried over from the published site.
--new fetches only listed stocks the site does not have yet, so one that was just added appears quickly.
"""
import argparse
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yfinance as yf

import sentiment
import universe
from validate import (chain_ok, clean_side, contracts_to_keep, in_range, is_relevant, num, pick_expiries,
                      prices_ok, put_call)

ROOT = Path(__file__).resolve().parent.parent
INDEXES = {"vix9d": "^VIX9D", "vix": "^VIX", "vix3m": "^VIX3M", "vix6m": "^VIX6M",
           "irx": "^IRX", "tnx": "^TNX"}
ETFS = ["SPY", "RSP", "HYG", "LQD", "IEF", "MTUM"]
PAUSE = 0.25
GIVE_UP = 12  # failures in a row that mean Yahoo is refusing us, not that one stock is odd
MAX_LOST = 5  # published stocks that may drop out of one refresh before we refuse to publish it


def now():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def retry(fn, tries=3):
    for i in range(tries):
        try:
            return fn()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(4 * 3 ** i)


def optional(fn, default):
    """For fields the model can live without."""
    try:
        return fn()
    except Exception as exc:
        print(f"  note: {type(exc).__name__}: {str(exc)[:100]}")
        return default


def history(ticker, period):
    h = retry(lambda: ticker.history(period=period, auto_adjust=False))
    if h.empty:
        raise ValueError("no price history")
    col = "Adj Close" if "Adj Close" in h else "Close"
    h = h[h[col].notna()]
    return [d.strftime("%Y-%m-%d") for d in h.index], [round(float(c), 4) for c in h[col]]


def option_data(ticker, spot, keep=None):
    """Returns the quotes the model uses, extra quotes held only to price open trades, and put/call ratios."""
    keep, listed = keep or {}, retry(lambda: ticker.options)
    chosen = pick_expiries(listed, dt.date.today())
    chain, held, tot = [], [], dict(cv=0, pv=0, co=0, po=0)
    for e in sorted({*chosen, *(e for e, _ in keep if e in listed)}):
        time.sleep(PAUSE)
        oc = retry(lambda: ticker.option_chain(e))
        entry, extra, used = {"expiry": e}, {"expiry": e}, e in chosen
        for side, frame, right in (("c", oc.calls, "call"), ("p", oc.puts, "put")):
            if used:
                tot[side + "v"] += int(frame.volume.fillna(0).sum())
                tot[side + "o"] += int(frame.openInterest.fillna(0).sum())
            rows = clean_side(frame.to_dict("records"), spot, keep.get((e, right), ()))
            entry[side] = [r for r in rows if in_range(r[0], spot)]
            extra[side] = [r for r in rows if not in_range(r[0], spot)]
        if used and entry["c"] and entry["p"]:
            chain.append(entry)
        else:
            extra = {"expiry": e, "c": sorted(entry["c"] + extra["c"]), "p": sorted(entry["p"] + extra["p"])}
        if extra["c"] or extra["p"]:
            held.append(extra)
    return chain, held, put_call(tot)


def fundamentals(ticker, info):
    income = optional(lambda: ticker.income_stmt, None)

    def annual(row, digits):
        s = income.loc[row].dropna().sort_index()
        return [[d.strftime("%Y-%m-%d"), num(v, digits)] for d, v in s.items()]

    foreign = info.get("financialCurrency") not in (None, info.get("currency"))
    pb = num(info.get("priceToBook"), 4)
    return {
        # Statements in another currency cannot be compared with a dollar price.
        "reportsIn": info["financialCurrency"] if foreign else None,
        "eps": num(info.get("trailingEps")), "forwardEps": num(info.get("forwardEps")),
        "annualEps": optional(lambda: annual("Diluted EPS", 3), []),
        # A tiny price-to-book means the book value belongs to another share class (Berkshire).
        "bookValue": num(info.get("bookValue")) if pb and pb > 0.05 else None, "debtToEquity": num(info.get("debtToEquity")),
        "currentRatio": num(info.get("currentRatio")), "dividendRate": num(info.get("dividendRate")) or 0,
        "marketCap": num(info.get("marketCap"), 0), "pe": num(info.get("trailingPE"), 2),
        "pb": num(info.get("priceToBook"), 2), "beta": num(info.get("beta"), 3),
        "roe": num(info.get("returnOnEquity"), 4),
        # For the financial summary only; none of these feed the forecast.
        "annualRevenue": optional(lambda: annual("Total Revenue", 0), []),
        "annualIncome": optional(lambda: annual("Net Income", 0), []),
        "revenue": num(info.get("totalRevenue"), 0), "revenueGrowth": num(info.get("revenueGrowth"), 4),
        "netIncome": num(info.get("netIncomeToCommon"), 0), "margin": num(info.get("profitMargins"), 4),
        "freeCashFlow": num(info.get("freeCashflow"), 0), "cash": num(info.get("totalCash"), 0),
        "debt": num(info.get("totalDebt"), 0), "payout": num(info.get("payoutRatio"), 4),
        # Yahoo gives these two as percentages.
        "dividendYield": percent(info.get("dividendYield")), "expenseRatio": percent(info.get("netExpenseRatio")),
        "low52": num(info.get("fiftyTwoWeekLow")), "high52": num(info.get("fiftyTwoWeekHigh")),
        "assets": num(info.get("totalAssets"), 0),
    }


def percent(x):
    x = num(x, 4)
    return None if x is None else round(x / 100, 6)


def first_sentence(text, limit=240):
    """What a company does, from the opening of Yahoo's profile. Skips the full stops in names such as "Inc."."""
    text = " ".join((text or "").split())
    end = re.search(r"(?<!\bInc)(?<!\bCo)(?<!\bCorp)(?<!\bLtd)(?<!\bplc)(?<!\bSt)(?<!\bN\.V)(?<!\bS\.A)(?<!\bU\.S)(?<!\b[A-Z])\.(?=\s+[A-Z]|$)", text)
    s = text[:end.end()] if end else text
    return s if len(s) <= limit else s[:limit].rsplit(" ", 1)[0].rstrip(",;") + "…"


def catalysts(ticker):
    cal = optional(lambda: ticker.calendar, {}) or {}
    today = dt.date.today()
    upcoming = [d for d in cal.get("Earnings Date", []) if d >= today]
    stamps = optional(lambda: list(ticker.get_earnings_dates(limit=20).index), [])
    past = sorted({d.strftime("%Y-%m-%d") for d in stamps if d.date() < today})
    next_day = min(upcoming) if upcoming else None
    ex = cal.get("Ex-Dividend Date")
    return {"nextEarnings": next_day.isoformat() if next_day else None,
            # A pre-market report hits options expiring the same day; an evening one does not.
            "beforeOpen": any(d.date() == next_day and d.hour < 12 for d in stamps),
            "earningsEstimated": bool(cal.get("Is Earnings Date Estimate", True)),
            "pastEarnings": past, "exDividend": ex.isoformat() if ex else None}


def headlines(ticker, symbol, name):
    out = []
    for item in optional(lambda: ticker.get_news(count=30), []) or []:
        c = item.get("content") or {}
        title = c.get("title")
        if not title or not c.get("pubDate") or not is_relevant(symbol, name, title):
            continue
        url = (c.get("canonicalUrl") or {}).get("url") or ""
        out.append({"title": title, "publisher": (c.get("provider") or {}).get("displayName"),
                    "url": url if url.startswith("https://") else None, "time": c["pubDate"]})
    return sorted(out, key=lambda n: n["time"], reverse=True)[:12]


def read_site(base, path):
    """A file from the published site, or None if it is not there. Raises if the site cannot be read."""
    def get():
        try:
            with urllib.request.urlopen(f"{base.rstrip('/')}/{path}", timeout=20) as r:
                return json.load(r)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise
    return retry(get)


def previous(base, path):
    try:
        return read_site(base, path) if base else None
    except Exception:
        return None


def collect_ticker(symbol, keep_legs, base):
    t = yf.Ticker(symbol)
    info = retry(lambda: t.info)
    price = num(info.get("regularMarketPrice"))
    if not price or not info.get("regularMarketTime"):
        raise ValueError("no quote")
    dates, closes = history(t, "10y")
    if not prices_ok(closes):
        raise ValueError("unusable price history")
    asof = dt.datetime.fromtimestamp(info["regularMarketTime"], dt.timezone.utc).isoformat()
    name = info.get("longName") or symbol
    old = previous(base, f"t/{symbol}.json")
    chain, held, pc = option_data(t, price, contracts_to_keep(old, keep_legs))
    has_options = bool(chain) or bool(optional(lambda: t.options, ()))
    data = {
        "symbol": symbol, "name": name, "sector": info.get("sector") or ("Fund" if info.get("quoteType") == "ETF" else "Other"),
        "industry": info.get("industry"), "about": first_sentence(info.get("longBusinessSummary")), "asOf": asof, "price": price,
        "prevClose": num(info.get("regularMarketPreviousClose")),
        "dates": dates, "closes": closes, "fundamentals": fundamentals(t, info),
        "catalysts": catalysts(t), "news": headlines(t, symbol, name),
        "chain": chain, "held": held, "putCall": pc, "chainAsOf": now().isoformat(), "chainSpot": price,
    }
    # With no listed options there is still a price forecast, just no trades.
    if has_options and not chain_ok(chain, price):
        # Yahoo blanks quotes after hours. Keep the last live chain with the spot it was quoted at.
        data["held"] = (old or {}).get("held", [])
        if old and chain_ok(old["chain"], old["chainSpot"]):
            for k in ("chain", "putCall", "chainAsOf", "chainSpot"):
                data[k] = old[k]
            print(f"  {symbol}: kept option quotes from {data['chainAsOf']}")
        else:
            data["chain"] = []
            print(f"  {symbol}: no live option quotes; price forecast only")
    return data


def collect_market():
    out = {"asOf": now().isoformat(), "series": {}}
    for key, symbol in {**INDEXES, **{e.lower(): e for e in ETFS}}.items():
        d, c = history(yf.Ticker(symbol), "2y")
        out["series"][key] = {"dates": d, "closes": c}
    spy = yf.Ticker("SPY")
    _, _, out["putCall"] = option_data(spy, out["series"]["spy"]["closes"][-1])
    return out


def write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def carry_over(symbols, base, out):
    """Copies today's published files for stocks this run does not fetch. Returns the ones found."""
    def one(s):
        old = previous(base, f"t/{s}.json")
        if old:
            write(out / "t" / f"{s}.json", old)
        return s if old else None

    with ThreadPoolExecutor(12) as pool:
        return {s for s in pool.map(one, symbols) if s}


def lost_stocks(published, wanted, out):
    """Stocks on the live site that this run has no data for at all."""
    return sorted(s for s, state in published.items() if state != "missing" and s in wanted and not (out / "t" / f"{s}.json").exists())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--history")
    ap.add_argument("--previous", help="base URL of the published data, used when a refresh fails")
    ap.add_argument("--only")
    ap.add_argument("--all", action="store_true", help="also fetch unlisted stocks with open paper trades")
    ap.add_argument("--new", action="store_true", help="fetch only stocks that are not published yet")
    ap.add_argument("--no-sentiment", action="store_true")
    a = ap.parse_args()
    out = Path(a.out)
    config = json.loads((ROOT / "config/universe.json").read_text(encoding="utf-8"))
    tickers = a.only.split(",") if a.only else universe.symbols(config)

    open_file = Path(a.history) / "open.json" if a.history else None
    open_picks = json.loads(open_file.read_text(encoding="utf-8")) if open_file and open_file.exists() else []
    unlisted = [] if a.only else sorted({p["symbol"] for p in open_picks} - {*tickers})

    published = {}
    if a.previous:
        try:
            site = read_site(a.previous, "status.json")
        except Exception as exc:
            sys.exit(f"cannot read the published site ({type(exc).__name__}); leaving it as it is")
        published = site["tickers"] if site else {}

    good, status, in_a_row = {}, {}, 0
    wanted = {*tickers, *unlisted}
    if a.new:
        found = carry_over([s for s in published if s in wanted and published[s] != "missing"], a.previous, out)
        status = {s: published[s] for s in found}
        tickers = [s for s in tickers if s not in found]
        print(f"carried over {len(found)} stocks; new: {', '.join(tickers) or 'none'}")
    elif a.all:
        tickers = tickers + unlisted
    else:
        # A stock whose last refresh failed stays marked until one succeeds.
        status = {s: "stale" if published.get(s) == "stale" else "daily" for s in carry_over(unlisted, a.previous, out)}
        print(f"carried over {len(status)} of {len(unlisted)} unlisted stocks with open paper trades")
    for s in tickers:
        if in_a_row >= GIVE_UP:
            old = previous(a.previous, f"t/{s}.json")
            status[s] = "stale" if old else "missing"
            if old:
                write(out / "t" / f"{s}.json", old)
            continue
        legs = [l for p in open_picks if p["symbol"] == s for l in p["legs"]]
        try:
            good[s] = collect_ticker(s, legs, a.previous)
            status[s] = "fresh"
            in_a_row = 0
            print(f"ok   {s}")
        except Exception as exc:
            # A ValueError is about this one stock's data. Anything else may be Yahoo refusing us.
            in_a_row += not isinstance(exc, ValueError)
            if in_a_row == GIVE_UP and not isinstance(exc, ValueError):
                print(f"STOP {GIVE_UP} failures in a row; keeping earlier data for the rest")
            print(f"FAIL {s}: {type(exc).__name__}: {str(exc)[:160]}")
            old = previous(a.previous, f"t/{s}.json")
            status[s] = "stale" if old else "missing"
            if old:
                write(out / "t" / f"{s}.json", old)
        time.sleep(PAUSE)

    if a.no_sentiment:
        for d in good.values():
            for n in d["news"]:
                n["score"] = None
        source = "unavailable"
    else:
        source = sentiment.score_all({s: d["news"] for s, d in good.items()})
    for s, d in good.items():
        d["sentimentSource"] = source
        write(out / "t" / f"{s}.json", d)

    try:
        market = collect_market()
        market["stale"] = False
    except Exception as exc:
        print(f"FAIL market: {type(exc).__name__}: {str(exc)[:160]}")
        market = previous(a.previous, "market.json")
        if not market:
            sys.exit("no market data and nothing to fall back on")
        market["stale"] = True
    write(out / "market.json", market)
    write(out / "status.json", {"generated": now().isoformat(), "tickers": status})

    fresh = sum(v == "fresh" for v in status.values())
    print(f"RESULT fresh={fresh}/{len(tickers)} sentiment={source}")
    if fresh < len(tickers) / 2:
        sys.exit("over half the tickers failed; not publishing")
    lost = lost_stocks(published, wanted, out)
    if lost:
        print(f"LOST {len(lost)}: {', '.join(lost[:20])}")
    if len(lost) > MAX_LOST:
        sys.exit(f"{len(lost)} published stocks would disappear; not publishing")


if __name__ == "__main__":
    main()
