# Options Desk

Search a US-listed stock or fund, see a modeled price range, and get the defined-risk options trade that ranks best for it, or a plain "no trade".

**Site:** https://yvheda.github.io/options-trading-app/

This is model output, not financial advice. It places no orders.

## How it works

1. GitHub Actions collects prices, option chains, financials and headlines from Yahoo Finance on weekdays at 15:07, 17:37, 19:37 and 21:47 UTC. Your own list is refreshed each time; about 465 other large companies and funds are refreshed once, by the 17:37 run. GitHub often starts these late, so check the data time on each page.
2. The browser runs 20,000 Monte Carlo paths per stock and blends them with the distribution that option prices imply.
3. Black-Scholes reprices every candidate trade at the planned exit across those paths, after spreads and commissions.
4. Trades are ranked. If nothing clears its costs, the answer is "no trade".

The Method page on the site gives the formulas, backtest results and live track record.

## Changing things

| To do this | Do this |
|---|---|
| Add a stock | Actions, "Add ticker", Run workflow |
| Remove a stock | Edit `config/universe.json` |
| Rebuild the once-a-day list (a few times a year) | Run `python collector/build_universe.py` and commit the result |
| Refresh now | Actions, "Refresh data", Run workflow. Tick the box to include the once-a-day list |
| Change caps, weights or costs | Edit `config/model.json` |
| Update Fed and CPI dates (yearly) | Edit `config/macro_events.json` |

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

## Data

Yahoo data comes through the unofficial `yfinance` library. Yahoo intends it for personal use.
