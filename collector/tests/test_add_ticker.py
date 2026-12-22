import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from add_ticker import FILE, add, problem  # noqa: E402

TEXT = FILE.read_text(encoding="utf-8")
CONFIG = json.loads(TEXT)


def test_new_symbol_joins_the_often_refreshed_list_once():
    new = add(TEXT, "ZZZZ")
    assert json.loads(new) == {**CONFIG, "tickers": CONFIG["tickers"] + ["ZZZZ"]}
    assert add(new, "ZZZZ") == new


def test_daily_symbol_moves_up():
    s = CONFIG["daily"][5]
    new = json.loads(add(TEXT, s))
    assert new["tickers"][-1] == s and s not in new["daily"]
    assert len(new["tickers"]) + len(new["daily"]) == len(CONFIG["tickers"]) + len(CONFIG["daily"])


def test_unusable_symbols_are_explained():
    ok = {"quoteType": "EQUITY", "currency": "USD"}
    assert problem("A", ok, 500) is None and problem("SPY", {**ok, "quoteType": "ETF"}, 500) is None
    assert "GBP" in problem("A", {**ok, "currency": "GBP"}, 500)
    assert "history" in problem("A", ok, 40)
    assert "no stock" in problem("A", {}, 500)
