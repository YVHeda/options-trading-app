# Momentum and value tests: rules fixed in advance

Written and committed before the test data was downloaded. Nothing below changes after seeing results.

## Data

- The stocks in `config/universe.json`, both lists, funds excluded. Daily dividend-adjusted closes from Yahoo.
- Today's large companies are used throughout, so past winners are over-represented. This flatters momentum. A failure is therefore more convincing than a pass.

## Momentum: four definitions, no others

All use only information available on the forecast date. Higher score = expected to do better.

1. **Sector-relative.** Return from 12 months ago to 1 month ago, less the average of the stock's sector (sectors with at least 5 stocks).
2. **Post-earnings drift.** Return on the latest earnings reaction (close before the report to close the day after) less the average stock's return over the same days, divided by the stock's daily volatility. Only reports 2 to 60 calendar days old count.
3. **52-week high.** Price divided by its highest close of the last 252 trading days.
4. **Market-adjusted.** Return from 12 months ago to 1 month ago, less beta times the average stock's return, divided by the volatility of what is left.

## Measurement

- Target: return over the next 15 trading days (about 3 weeks), starting the day after the score is known.
- Test dates every 15 trading days, so windows never overlap. A date needs at least 50 stocks with a score.
- On each date: rank correlation between score and return across stocks. Each date is one observation. t = mean / (standard deviation / sqrt(dates)).

## Pass mark

- **First period:** test dates in 2017-2022. Mean above zero and t > 2.5.
- **Second period:** test dates in 2023-2026. Looked at only for definitions that passed the first. Mean above zero.
- Both required. If several pass, the one with the highest first-period t is used. If none pass, momentum stays off.

## Value against the stock's own past

- Score: trailing earnings yield now, less its average over the available earlier years for the same stock. Annual diluted EPS counts as known 90 days after the fiscal year ends.
- Target: next 63 trading days. Test dates every 63 trading days. Same statistic.
- Yahoo has about four years of annual earnings, so this gives roughly ten observations and cannot be split in two. It is adopted only if t > 2.5; otherwise Graham value stays as it is.
