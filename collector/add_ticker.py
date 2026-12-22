"""Adds one stock or fund to the often-refreshed list after checking that Yahoo has usable data for it."""
import json
import re
import sys

import yfinance as yf

from build_universe import FILE, dump


def add(text, symbol):
    """Returns the updated file text, or the same text if the symbol is already refreshed often."""
    config = json.loads(text)
    if symbol in config["tickers"]:
        return text
    config["tickers"].append(symbol)
    config["daily"] = [s for s in config["daily"] if s != symbol]
    return dump(config)


def problem(symbol, info, days):
    """Why this symbol cannot be used, or None."""
    if info.get("quoteType") not in ("EQUITY", "ETF"):
        return f"Yahoo has no stock or fund called {symbol}."
    if info.get("currency") != "USD":
        return f"{symbol} is priced in {info.get('currency')}. Only dollar-priced listings are supported; try its US listing."
    if days < 260:
        return f"{symbol} has {days} days of price history. The model needs about a year (260 trading days)."
    return None


def main():
    symbol = sys.argv[1].strip().upper().replace(".", "-")
    if not re.fullmatch(r"[A-Z]{1,5}(-[A-Z]{1,2})?", symbol):
        sys.exit("That does not look like a US stock symbol.")
    t = yf.Ticker(symbol)
    try:
        info, days = t.info, len(t.history(period="2y"))
    except Exception as exc:
        sys.exit(f"Yahoo returned nothing for {symbol} ({type(exc).__name__}). Check the symbol and try again.")
    why = problem(symbol, info, days)
    if why:
        sys.exit(why)
    if not t.options:
        print(f"Note: {symbol} has no listed options, so the site will show a price forecast only.")
    text = FILE.read_text(encoding="utf-8")
    new = add(text, symbol)
    print(f"{symbol} is already refreshed four times a day." if new == text else f"Added {symbol}.")
    FILE.write_text(new, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
