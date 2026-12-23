import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch  # noqa: E402
import sentiment  # noqa: E402
from validate import chain_ok, clean_side, contracts_to_keep, is_relevant, num, pick_expiries, put_call  # noqa: E402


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
    chosen = pick_expiries(e, today)
    assert e[0] not in chosen and e[1] in chosen and e[5] in chosen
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
    chain, held, _ = fetch.option_data(ticker, 100, contracts_to_keep(None, legs))
    first = next(e for e in chain if e["expiry"] == dates[0])
    assert [r[0] for r in first["c"]] == [r[0] for r in first["p"]] == [100]
    # A strike the model would ignore is kept to one side, so it cannot change a forecast.
    assert held == [{"expiry": dates[0], "c": [[300, 0.1, 0.2, 1, 1]], "p": []}]


def test_published_contracts_stay_priced_until_they_expire(monkeypatch):
    """Trades tracked in a browser are invisible to us, so replay a hold day by day."""
    from types import SimpleNamespace

    import pandas as pd

    monkeypatch.setattr(fetch, "PAUSE", 0)
    start = dt.date(2026, 12, 22)
    listed = [start + dt.timedelta(days=d) for d in range(3, 760, 7)]
    frame, old, offered = pd.DataFrame([row(100, 5, 5.2)]), None, set()
    for n in range(40):
        day = start + dt.timedelta(days=n)
        monkeypatch.setattr(fetch.dt, "date", type("D", (dt.date,), {"today": classmethod(lambda cls: day)}))
        dates = [d.isoformat() for d in listed if d >= day]
        ticker = SimpleNamespace(options=dates, option_chain=lambda e: SimpleNamespace(calls=frame, puts=frame))
        chain, held, _ = fetch.option_data(ticker, 100, contracts_to_keep(old, []))
        old = {"chain": chain, "held": held}
        offered |= {e["expiry"] for e in chain}
        assert {e for e in offered if e >= day.isoformat()} <= {e["expiry"] for e in chain + held}
        assert not {e["expiry"] for e in chain} & {e["expiry"] for e in held}
        assert [e["expiry"] for e in chain] == pick_expiries(dates, day)


def run_main(monkeypatch, tmp_path, collect, args, site):
    monkeypatch.setattr(fetch, "ROOT", tmp_path)
    (tmp_path / "config").mkdir()
    (tmp_path / "config/universe.json").write_text('{"screened": ["A"], "funds": [], "added": []}')
    # D1 and D2 left the list while the site still had trades open in them.
    (tmp_path / "open.json").write_text('[{"symbol": "D1", "legs": []}, {"symbol": "D2", "legs": []}, {"symbol": "A", "legs": []}]')
    monkeypatch.setattr(fetch, "collect_ticker", collect)
    monkeypatch.setattr(fetch, "collect_market", lambda: {})
    monkeypatch.setattr(fetch, "previous", lambda base, path: site.get(path))
    monkeypatch.setattr(fetch, "read_site", lambda base, path: site.get(path))
    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    monkeypatch.setattr(sys, "argv", ["x", "--out", str(tmp_path / "o"), "--history", str(tmp_path), "--no-sentiment", *args])
    fetch.main()
    return fetch.json.loads((tmp_path / "o/status.json").read_text())["tickers"]


def test_unlisted_stocks_with_open_trades_are_carried_over_between_full_runs(monkeypatch, tmp_path):
    asked = []
    status = run_main(monkeypatch, tmp_path, lambda s, *_: asked.append(s) or {"symbol": s, "news": []}, [], {"t/D1.json": {"x": 1}})
    assert asked == ["A"]
    assert status == {"D1": "daily", "A": "fresh"}
    assert (tmp_path / "o/t/D1.json").exists() and not (tmp_path / "o/t/D2.json").exists()


def test_full_run_fetches_everything(monkeypatch, tmp_path):
    status = run_main(monkeypatch, tmp_path, lambda s, *_: {"symbol": s, "news": []}, ["--all"], {})
    assert status == {"A": "fresh", "D1": "fresh", "D2": "fresh"}


LIVE = ["--previous", "https://site"]


def good(s, *_):
    return {"symbol": s, "news": []}


def test_a_new_stock_is_fetched_without_refetching_the_rest(monkeypatch, tmp_path):
    asked = []
    def collect(s, *_):
        asked.append(s)
        return good(s)
    site = {"t/D1.json": {"x": 1}, "t/D2.json": {"x": 1}, "status.json": {"tickers": {"D1": "stale", "D2": "fresh"}}}
    assert run_main(monkeypatch, tmp_path, collect, LIVE + ["--new"], site) == {"D1": "stale", "D2": "fresh", "A": "fresh"}
    assert asked == ["A"]


def test_failed_refresh_stays_marked_until_one_succeeds(monkeypatch, tmp_path):
    def fails_d1(s, *_):
        if s == "D1":
            raise ValueError("empty")
        return good(s)

    files = {"t/D1.json": {"x": 1}, "t/D2.json": {"x": 1}}
    site = {**files, "status.json": {"tickers": {"A": "fresh", "D1": "fresh", "D2": "fresh"}}}
    for i, (collect, args, want) in enumerate([(fails_d1, ["--all"], "stale"), (good, [], "stale"), (good, ["--all"], "fresh"), (good, [], "daily")]):
        folder = tmp_path / str(i)
        folder.mkdir()
        status = run_main(monkeypatch, folder, collect, LIVE + args, site)
        assert status["D1"] == want
        site = {**files, "status.json": {"tickers": status}}


def test_never_publishes_a_site_that_lost_its_stocks(monkeypatch, tmp_path):
    import pytest

    monkeypatch.setattr(fetch, "MAX_LOST", 1)
    live = {"status.json": {"tickers": {"A": "fresh", "D1": "daily", "D2": "daily"}}}
    (tmp_path / "a").mkdir()
    with pytest.raises(SystemExit, match="2 published stocks would disappear"):
        run_main(monkeypatch, tmp_path / "a", good, LIVE, live)
    (tmp_path / "b").mkdir()
    assert set(run_main(monkeypatch, tmp_path / "b", good, LIVE, {**live, "t/D1.json": {"x": 1}})) == {"A", "D1"}
    # Stocks dropped from the list on purpose are not lost.
    (tmp_path / "c").mkdir()
    gone = {"status.json": {"tickers": {"A": "fresh", "OLD1": "daily", "OLD2": "daily", "OLD3": "daily"}}}
    assert set(run_main(monkeypatch, tmp_path / "c", good, LIVE, gone)) == {"A"}


def test_stops_when_the_site_cannot_be_read(monkeypatch, tmp_path):
    import pytest

    def down(*_, **__):
        raise fetch.urllib.error.HTTPError("u", 503, "down", None, None)

    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    monkeypatch.setattr(fetch.urllib.request, "urlopen", down)
    monkeypatch.setattr(sys, "argv", ["x", "--out", str(tmp_path), *LIVE])
    with pytest.raises(SystemExit, match="cannot read the published site"):
        fetch.main()
    assert fetch.previous("https://site", "x") is None


def test_first_sentence_ignores_full_stops_inside_names():
    f = fetch.first_sentence
    assert f("Linde plc operates as an industrial gas company. It offers oxygen.") == "Linde plc operates as an industrial gas company."
    assert f("U.S. Bancorp, Inc. provides banking. More.") == "U.S. Bancorp, Inc. provides banking."
    assert f("JPMorgan Chase & Co. operates in the U.S. and abroad. More.") == "JPMorgan Chase & Co. operates in the U.S. and abroad."
    assert f(None) == "" and len(f("word " * 100)) <= 241
