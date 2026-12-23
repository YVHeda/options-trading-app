"""Scores headlines with FinBERT. Any failure leaves scores as None (neutral)."""

# One exact copy of the model, so a changed upload cannot reach the site.
REVISION = "0bc2ac10dda6929bcb1f77ccc43c7ec5c424f031"


def score_all(news_by_symbol):
    """Sets item['score'] in [-1, 1] in place. Returns 'finbert' or 'unavailable'."""
    items = [n for news in news_by_symbol.values() for n in news]
    for n in items:
        n["score"] = None
    if not items:
        return "finbert"
    try:
        from transformers import pipeline

        clf = pipeline("text-classification", model="ProsusAI/finbert", revision=REVISION,
                       model_kwargs={"use_safetensors": True}, top_k=None, device=-1)
        results = clf([n["title"] for n in items], batch_size=16, truncation=True)
        for n, res in zip(items, results):
            p = {r["label"].lower(): r["score"] for r in res}
            n["score"] = round(p.get("positive", 0) - p.get("negative", 0), 3)
        return "finbert"
    except Exception as exc:
        print(f"WARN sentiment unavailable: {type(exc).__name__}: {str(exc)[:200]}")
        for n in items:
            n["score"] = None
        return "unavailable"
