"""Checks that Yahoo has usable data for a stock or fund, and adds it to the list.

Usage: python add_ticker.py ROKU to check, then the same with --write to add it. They are apart so that the step
with permission to change the repository needs no outside packages. Also accepts the title of a request made on the site, "Add ticker: ROKU".
"""
import json
import re
import sys

from universe import FILE, dump, symbols


def add(text, symbol):
    """Returns the updated file text, or the same text if the symbol is already on the list."""
    config = json.loads(text)
    if symbol in symbols(config):
        return text
    config["added"].append(symbol)
    return dump(config)


def parse(text):
    return re.sub(r"^add ticker:", "", text.strip(), flags=re.I).strip().upper().replace(".", "-")


def problem(symbol, info, days):
    """Why this symbol cannot be used, or None."""
    if info.get("quoteType") not in ("EQUITY", "ETF"):
        return f"Yahoo has no stock or fund called {symbol}."
    if info.get("currency") != "USD":
        return f"{symbol} is priced in {info.get('currency')}. Only dollar-priced listings are supported; try its US listing."
    if days < 260:
        return f"{symbol} has {days} days of price history. The model needs about a year (260 trading days)."
    return None


def valid(symbol):
    return re.fullmatch(r"[A-Z]{1,5}(-[A-Z]{1,2})?", symbol) is not None


def check(symbol):
    import yfinance as yf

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


def write(symbol):
    text = FILE.read_text(encoding="utf-8")
    new = add(text, symbol)
    print(f"{symbol} is already on the list." if new == text else f"Added {symbol}.")
    FILE.write_text(new, encoding="utf-8", newline="\n")


def main():
    args = [a for a in sys.argv[1:] if a != "--write"]
    symbol = parse(args[0])
    if not valid(symbol):
        sys.exit("That does not look like a US stock symbol.")
    (write if "--write" in sys.argv else check)(symbol)


if __name__ == "__main__":
    main()
