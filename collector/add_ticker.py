"""Adds one stock to config/universe.json after checking that Yahoo has shares and options for it."""
import json
import re
import sys
from pathlib import Path

import yfinance as yf

FILE = Path(__file__).resolve().parent.parent / "config/universe.json"


def add(text, symbol):
    """Returns the updated file text, or the same text if the symbol is already listed."""
    if symbol in json.loads(text)["tickers"]:
        return text
    new = re.sub(r'("tickers"\s*:\s*\[.*?)(\s*\])', rf'\1,\n    "{symbol}"\2', text, count=1, flags=re.S)
    assert json.loads(new)["tickers"][-1] == symbol
    return new


def main():
    symbol = sys.argv[1].strip().upper().replace(".", "-")
    if not re.fullmatch(r"[A-Z]{1,5}(-[A-Z])?", symbol):
        sys.exit("That does not look like a US stock symbol.")
    t = yf.Ticker(symbol)
    if t.info.get("quoteType") != "EQUITY":
        sys.exit(f"Yahoo has no stock called {symbol}. Funds and indexes are not supported.")
    if len(t.options) < 4:
        sys.exit(f"{symbol} has too few option expiries to analyze.")
    text = FILE.read_text(encoding="utf-8")
    new = add(text, symbol)
    print(f"{symbol} is already listed." if new == text else f"Added {symbol}.")
    FILE.write_text(new, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
