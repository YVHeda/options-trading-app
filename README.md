# Options Desk

Pick from a list of large, profitable, dividend-paying companies, or add your own, see a modeled price range, and get the defined-risk options trade that ranks best for it, or a plain "no trade".

**Site:** https://yvheda.github.io/options-trading-app/

This is model output, not financial advice. It places no orders.

## How it works

1. GitHub Actions collects prices, option chains, financials and headlines from Yahoo Finance on weekdays at 15:07, 17:37, 19:37 and 21:47 UTC. Stocks that left the list while the site still has a paper trade open in them are updated by the 17:37 run until it closes. GitHub often starts these late, so check the data time on each page.
2. The browser runs 20,000 Monte Carlo paths per stock and blends them with the distribution that option prices imply.
3. Black-Scholes reprices every candidate trade at the planned exit across those paths, after spreads and commissions.
4. Trades are ranked. If nothing clears its costs, the answer is "no trade".

The Method page on the site gives the formulas, backtest results and live track record.

## Changing things

| To do this | Do this |
|---|---|
| Add a stock | Use "Add a stock" on the Market page, or Actions, "Add ticker", Run workflow |
| Remove a stock | Edit `config/universe.json` |
| Rerun the screen (about 30 minutes) | Run `python research/screen.py --refresh --apply`, then `python collector/cache_left_out.py --site https://yvheda.github.io/options-trading-app/data`, add a line to `config/about.json` for each new company, and commit |
| Refresh now | Actions, "Refresh data", Run workflow. The boxes include unlisted stocks with open paper trades, or load only stocks just added |
| Change caps, weights or costs | Edit `config/model.json` |
| Update Fed and CPI dates (yearly) | Edit `config/macro_events.json` |

## The list

`config/universe.json` has three parts: `screened` companies, `funds`, and stocks `added` by request. Only the first is screened, by `research/screen.py`, in this order:

1. Worth more than $75 billion.
2. A profit in at least 4 of the last 8 quarters.
3. A dividend yield that reached 2% at some point in the last two years, not counting one-off specials.
4. No sector above 30% of the list; its smallest companies go first.

`research/screen.json` has every company's figures and the rule it failed. `cache/left_out.json` keeps the site's last analysis of the ones that left, and the site shows it when you search for one. Full snapshots, with prices and option quotes, are in `cache/full/` on the computer that ran the script and are not committed.

Funds are the nearest Vanguard equivalents. Their options trade very little, so most will show no trade.

## Choices worth knowing

- **Momentum is off by default.** In the backtest it did not predict returns. Each stock page has a switch, and `momentum.enabled` changes the default.
- **A high price against Graham value does not lower a forecast.** Nearly every large company looks expensive on Graham's formula, which would make almost every one-year view bearish. Set `graham.bearishWeight` above 0 to change this.
- **Other kinds of momentum** were tested under rules fixed in advance. See `research/PROTOCOL.md` and the Method page.
- **Volatility trades lost in a history test** (`research/volatility.py`): when options looked cheap to the model, they were usually still too expensive.
- **Volatility trades are listed apart from directional ones.** With momentum off, nearly all short trades are volatility trades.
- **Your limits and tracked trades stay in your browser.** They are never sent to GitHub.
- **Strategy profits are not backtested**, because Yahoo has no historical option prices. The live record builds up from daily logs on the `data` branch, with directional and volatility trades scored apart.
- **Published options stay priced until they expire**, so trades tracked in a browser can be valued to the end. Those extra quotes sit under `held` and never affect a forecast.
- **A refresh that would drop more than five published stocks is not published.** The site keeps its last good version and the run fails.

## Running it locally

Needs Python 3.13 and Node 26.

```
pip install -r collector/requirements.txt
python collector/fetch.py --out web/public/data --no-sentiment
cd web
npm install
npm run prepare-data
npm run dev
```

Tests: `python -m pytest collector`, and `npm test` in `web`. Backtest: `npm run backtest` in `web`.

## Security and privacy

- The site has no accounts, cookies, analytics or server. Limits and tracked trades are kept in the browser and never sent. Browsers share that storage between all sites under the same `github.io` name.
- Everything in this repository is public, including the list and requests to add a stock.
- The published page may load only its own files (see `CSP` in `web/vite.config.ts`).
- Workflow jobs that run outside packages have read-only access. Jobs that can write install nothing. Actions, PyTorch, Transformers and the headline model are pinned to exact versions, so update them by hand.

## Data

Yahoo data comes through the unofficial `yfinance` library. Yahoo intends it for personal use.
