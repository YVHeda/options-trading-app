import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch  # noqa: E402
import sentiment  # noqa: E402
from validate import chain_ok, clean_side, is_relevant, num, pick_expiries, put_call  # noqa: E402


def row(k, bid, ask, v=1, oi=1):
    return dict(strike=k, bid=bid, ask=ask, volume=v, openInterest=oi)


def test_num_rejects_bad_values():
    assert num(float("nan")) is None and num(None) is None and num("x") is None
    assert num(float("inf")) is None and num("-1.5") == -1.5


def test_clean_side_drops_unusable_quotes():
    rows = [row(100, 1, 1.2), row(101, 0, 0), row(102, 2, 1), row(103, None, 1),
            row(10, 1, 2), row(105, 0, 0.05, float("nan"), None)]
    assert clean_side(rows, 100) == [[100, 1, 1.2, 1, 1], [105, 0, 0.05, 0, 0]]


def test_clean_side_keeps_strikes_of_open_picks():
    assert clean_side([row(10, 1, 2)], 100, {10})


def test_pick_expiries():
    today = dt.date(2026, 1, 1)
    e = [(today + dt.timedelta(days=d)).isoformat() for d in (1, 15, 30, 31, 90, 400)]
    chosen = pick_expiries(e, today, keep={e[3]})
    assert e[0] not in chosen and e[1] in chosen and e[3] in chosen and e[5] in chosen
    assert pick_expiries([], today) == []


def test_chain_ok_detects_after_hours_blanks():
    live = [{"c": [[k, 1, 1.1, 0, 0] for k in range(95, 105)], "p": [[k, 1, 1.1, 0, 0] for k in range(95, 105)]}]
    dead = [{"c": [[k, 0, 1.1, 0, 0] for k in range(95, 105)], "p": []}]
    assert chain_ok(live, 100) and not chain_ok(dead, 100) and not chain_ok([], 100)


def test_put_call_handles_zero_volume():
    assert put_call(dict(cv=0, pv=5, co=10, po=5)) == {"volume": None, "openInterest": 0.5}


def test_relevance():
    assert is_relevant("AAPL", "Apple Inc.", "Apple beats estimates")
    assert is_relevant("V", "Visa Inc.", "Visa raises dividend")
    assert not is_relevant("V", "Visa Inc.", "V shaped recovery for airlines")
    assert not is_relevant("AAPL", "Apple Inc.", "Nvidia beats estimates")
    assert is_relevant("HD", "The Home Depot, Inc.", "Home Depot cuts outlook")


def test_retry_recovers_from_throttling(monkeypatch):
    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise RuntimeError("429")
        return "ok"

    assert fetch.retry(flaky) == "ok"


def test_failed_ticker_uses_previous_data(monkeypatch, tmp_path):
    def boom(symbol, *_):
        if symbol == "BAD":
            raise ValueError("empty")
        return {"symbol": symbol, "news": []}

    monkeypatch.setattr(fetch, "collect_ticker", boom)
    monkeypatch.setattr(fetch, "collect_market", lambda: {})
    monkeypatch.setattr(fetch, "previous", lambda base, path: {"old": True} if "BAD" in path else None)
    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    monkeypatch.setattr(sys, "argv", ["x", "--out", str(tmp_path), "--only", "A,BAD", "--no-sentiment"])
    fetch.main()
    assert "stale" in (tmp_path / "status.json").read_text()
    assert "old" in (tmp_path / "t/BAD.json").read_text()


def test_sentiment_failure_is_neutral(monkeypatch):
    monkeypatch.setitem(sys.modules, "transformers", None)
    news = {"A": [{"title": "x"}]}
    assert sentiment.score_all(news) == "unavailable" and news["A"][0]["score"] is None


def test_logged_trades_keep_their_contracts(monkeypatch):
    """Legs use the format web/scripts/prepare.ts writes to open.json."""
    from types import SimpleNamespace

    import pandas as pd

    monkeypatch.setattr(fetch, "PAUSE", 0)
    today = dt.date.today()
    dates = [(today + dt.timedelta(days=d)).isoformat() for d in (20, 50, 90, 200, 400)]
    frame = pd.DataFrame([row(100, 5, 5.2), row(300, 0.1, 0.2)])
    ticker = SimpleNamespace(options=dates, option_chain=lambda e: SimpleNamespace(calls=frame, puts=frame))
    legs = [{"right": "call", "strike": 300, "expiry": dates[0], "qty": 1}]
    chain, _ = fetch.option_data(ticker, 100, legs)
    first = next(e for e in chain if e["expiry"] == dates[0])
    assert [r[0] for r in first["c"]] == [100, 300]
    assert [r[0] for r in first["p"]] == [100]


def run_main(monkeypatch, tmp_path, collect, args, site):
    monkeypatch.setattr(fetch, "ROOT", tmp_path)
    (tmp_path / "config").mkdir()
    (tmp_path / "config/universe.json").write_text('{"tickers": ["A"], "daily": ["D1", "D2"]}')
    monkeypatch.setattr(fetch, "collect_ticker", collect)
    monkeypatch.setattr(fetch, "collect_market", lambda: {})
    monkeypatch.setattr(fetch, "previous", lambda base, path: site.get(path))
    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    monkeypatch.setattr(sys, "argv", ["x", "--out", str(tmp_path / "o"), "--no-sentiment", *args])
    fetch.main()
    return fetch.json.loads((tmp_path / "o/status.json").read_text())["tickers"]


def test_daily_stocks_are_carried_over_between_full_runs(monkeypatch, tmp_path):
    asked = []
    status = run_main(monkeypatch, tmp_path, lambda s, *_: asked.append(s) or {"symbol": s, "news": []}, [], {"t/D1.json": {"x": 1}})
    assert asked == ["A"]
    assert status == {"D1": "daily", "A": "fresh"}
    assert (tmp_path / "o/t/D1.json").exists() and not (tmp_path / "o/t/D2.json").exists()


def test_full_run_fetches_everything(monkeypatch, tmp_path):
    status = run_main(monkeypatch, tmp_path, lambda s, *_: {"symbol": s, "news": []}, ["--all"], {})
    assert status == {"A": "fresh", "D1": "fresh", "D2": "fresh"}


def test_universe_skips_preferreds_and_second_share_classes():
    from build_universe import choose
    def q(s, n, v, cap=1, t="EQUITY"):
        return dict(symbol=s, longName=n, averageDailyVolume3Month=v, marketCap=cap, quoteType=t)
    quotes = [q("GOOG", "Alphabet", 9e6, 9), q("GOOGL", "Alphabet", 5e6, 9), q("BRK-B", "Berkshire", 4e6, 8), q("BRK-A", "Berkshire", 1e3, 8),
              q("JPM-PC", "JPMorgan", 9e6, 7), q("TINY", "Tiny", 1e4, 6), q("XYZ", "Block", 6e6, 5), q("ZZ", "Last", 6e6, 1)]
    assert choose(quotes, {"GOOGL"}, 2) == ["BRK-B", "XYZ"]
