import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from add_ticker import add, parse, problem  # noqa: E402
from universe import FILE, dump, symbols  # noqa: E402

TEXT = dump({"screened": ["JPM", "PG"], "funds": ["VOO"], "added": []})


def test_new_symbol_is_added_once_and_kept_apart_from_the_screened_list():
    new = add(TEXT, "ZZZZ")
    assert json.loads(new) == {"screened": ["JPM", "PG"], "funds": ["VOO"], "added": ["ZZZZ"]}
    assert add(new, "ZZZZ") == new and add(TEXT, "PG") == TEXT and add(TEXT, "VOO") == TEXT


def test_the_real_list_has_no_repeats_and_survives_rewriting():
    text = FILE.read_text(encoding="utf-8")
    config = json.loads(text)
    assert dump(config) == text
    assert len(symbols(config)) == sum(map(len, config.values()))


def test_requests_from_the_site_are_read():
    assert [parse(x) for x in ("roku", "Add ticker: brk.b", " ADD TICKER:  spot ")] == ["ROKU", "BRK-B", "SPOT"]


def test_unusable_symbols_are_explained():
    ok = {"quoteType": "EQUITY", "currency": "USD"}
    assert problem("A", ok, 500) is None and problem("SPY", {**ok, "quoteType": "ETF"}, 500) is None
    assert "GBP" in problem("A", {**ok, "currency": "GBP"}, 500)
    assert "history" in problem("A", ok, 40)
    assert "no stock" in problem("A", {}, 500)
