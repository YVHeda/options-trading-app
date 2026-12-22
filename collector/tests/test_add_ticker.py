import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from add_ticker import FILE, add  # noqa: E402


def test_add_appends_once_and_keeps_the_rest():
    text = FILE.read_text(encoding="utf-8")
    new = add(text, "ZZZZ")
    assert json.loads(new)["tickers"] == json.loads(text)["tickers"] + ["ZZZZ"]
    assert {k: v for k, v in json.loads(new).items() if k != "tickers"} == {k: v for k, v in json.loads(text).items() if k != "tickers"}
    assert add(new, "ZZZZ") == new
