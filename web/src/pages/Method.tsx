import { useCallback } from 'react'
import backtest from '../../../config/backtest.json'
import macro from '../../../config/macro_events.json'
import research from '../../../config/research.json'
import vol from '../../../config/volatility_test.json'
import type { Summary } from '../engine/summary.ts'
import { Board, Sheet } from '../ui/Board.tsx'
import { axis, Chart, tip, type Colors } from '../ui/Chart.tsx'
import { day, pct, signedPct, signedUsd, stamp } from '../ui/format.ts'
import { baseConfig as c } from '../ui/state.ts'

const LEVELS = ['50', '80', '95'] as const
const KIND = { directional: 'Directional', volatility: 'Volatility', none: 'Logged before kinds were recorded' }
const num = (x: number, d: number) => x.toFixed(d).replace('-', '−')

interface Period { mean: number; t: number; dates: number; stocks: number }
const tests = research as unknown as { stocks: number; winner: string | null; momentum: { id: string; label: string; first: Period; second: Period | null; passed: boolean }[]; value: Period & { passed: boolean } }

function Screening({ s }: { s: Summary }) {
  const { rules: r, dropped: d, screened, selected, asOf } = s.screen
  const steps: [string, number][] = [
    [`Worth more than $${r.minMarketCap / 1e9} billion`, d.size ?? 0],
    [`Made a profit in at least ${r.minProfitableQuarters} of the last ${r.quartersWindow} quarters`, d.profit ?? 0],
    [`Dividend yield reached ${pct(r.minYield)} at some point in the last two years`, d.dividend ?? 0],
    ['Has US-listed options', d.options ?? 0], [`No sector above ${pct(r.maxSectorShare)} of the list, dropping its smallest companies first`, d.sector ?? 0],
  ]
  let left = screened
  return (
    <section className="panel w12 stack">
      <h2>How the list was chosen</h2>
      <p className="prose">{screened} large US-listed companies were screened on {day(asOf, true)}, and {selected} passed. Funds are kept apart from the screen, and so is any stock you add yourself.</p>
      <div className="scroll"><table>
        <thead><tr><th>Rule, in order</th><th className="r">Removed</th><th className="r">Left</th></tr></thead>
        <tbody>{steps.map(([rule, n]) => { left -= n; return <tr key={rule}><td>{rule}</td><td className="r">{n}</td><td className="r">{left}</td></tr> })}</tbody>
      </table></div>
      <p className="prose small quiet">A company can pass the dividend rule on a past yield and pay less today. One-off special dividends do not count. Search for a company that was left out to see why, and what the site last knew about it.</p>
    </section>
  )
}

export function Method({ s }: { s: Summary }) {
  const [short, long] = backtest.results, t = s.track, scored = t.forecasts.filter(f => f.count), done = t.kinds.some(k => k.closed)
  const build = useCallback((k: Colors) => ({
    grid: { left: 8, right: 8, top: 24, bottom: 4, containLabel: true },
    tooltip: { ...tip(k), trigger: 'axis' as const, valueFormatter: (v: unknown) => pct(Number(v), 1) },
    xAxis: { type: 'category' as const, data: LEVELS.map(l => `${l}% range`), ...axis(k) },
    yAxis: { type: 'value' as const, max: 1, ...axis(k), axisLabel: { color: k.ink2, formatter: (v: number) => pct(v) } },
    series: [
      { name: 'Promised', type: 'bar' as const, barWidth: 26, data: LEVELS.map(l => +l / 100), color: k.neutral, itemStyle: { borderRadius: [4, 4, 0, 0] } },
      ...backtest.results.map((r, i) => ({
        name: i ? '3 months' : '3 weeks', type: 'bar' as const, barWidth: 26, data: LEVELS.map(l => r.coverage[l]), color: i ? k.orange : k.blue, itemStyle: { borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top' as const, color: k.ink, fontSize: 11, formatter: (p: { value: unknown }) => pct(Number(p.value)) },
      })),
    ],
  }), [])
  return (
    <>
      <Board><h1>Method and track record</h1><p className="quiet" style={{ marginTop: 6 }}>Data refreshed {stamp(s.generated)}. Backtest run {day(backtest.run, true)}.</p></Board>
      <Sheet><div className="grid">
      <section className="panel w7">
        <h2>Are the price ranges honest?</h2>
        <p className="quiet small">{short.forecasts.toLocaleString()} past 3-week forecasts on {backtest.stocks} stocks since {short.from!.slice(0, 4)}, using only prices known at the time.</p>
        <Chart build={build} height={280} label="Promised versus actual coverage of forecast ranges"
          legend={k => [{ color: k.neutral, name: 'Promised' }, { color: k.blue, name: '3 weeks, actual' }, { color: k.orange, name: '3 months, actual' }]}
          table={{ head: ['Range', '3 weeks', '3 months'], rows: LEVELS.map(l => [`${l}%`, ...backtest.results.map(r => pct(r.coverage[l], 1))]) }} />
        <p className="small" style={{ marginTop: 10 }}>This tests the historical half of the model. Yahoo has no past option prices, so the option-implied half is untested. Today’s large companies also flatter the past, because failures are not in the list.</p>
      </section>
      <section className="panel w5 stack">
        <h2>Momentum did not help in this test</h2>
        <p>Stocks with stronger momentum did not go on to do better. The link between score and later return was {num(short.momentum.rankCorrelation, 3)} at 3 weeks (t = {num(short.momentum.rankCorrelationT, 1)}) and {num(long.momentum.rankCorrelation, 3)} at 3 months (t = {num(long.momentum.rankCorrelationT, 1)}). A t beyond ±2 would suggest a real effect.</p>
        <p>So momentum is off by default. You can switch it on for any stock.</p>
        <p>Extreme moves without earnings behind them tended to partly reverse ({short.overreaction.count} cases), which fits Graham’s view. The sample is too small and clustered to trade on alone.</p>
      </section>
      <Screening s={s} />
      <section className="panel w12 stack">
        <h2>Could another kind of momentum work?</h2>
        <p className="prose">Four other definitions were tested on {tests.stocks} companies. The rules and the pass mark were <a href="https://github.com/YVHeda/options-trading-app/blob/main/research/PROTOCOL.md">written down before the test data was downloaded</a>: t above 2.5 in 2017-2022, then the same direction in 2023-2026. {tests.winner ? '' : 'None passed, so momentum stays off.'}</p>
        <div className="scroll"><table>
          <thead><tr><th>Definition</th><th className="r">Link to later return, 2017-2022</th><th className="r">t</th><th className="r">2023-2026</th><th>Result</th></tr></thead>
          <tbody>{tests.momentum.map(m => <tr key={m.id}><td>{m.label}</td><td className="r">{num(m.first.mean, 3)}</td><td className="r">{num(m.first.t, 1)}</td><td className="r">{m.second ? num(m.second.mean, 3) : 'Not opened'}</td><td>{m.passed ? 'Passed' : 'Did not pass'}</td></tr>)}</tbody>
        </table></div>
        <p className="prose">Comparing each stock’s earnings yield with its own past gave {num(tests.value.mean, 3)} (t = {num(tests.value.t, 1)}) on only {tests.value.dates} dates, because Yahoo has about four years of earnings. {tests.value.passed ? 'It passed.' : 'It did not pass, so Graham value is unchanged.'}</p>
      </section>
      <section className="panel w12 stack">
        <h2>Volatility trades lost in this test</h2>
        <p className="prose">The model buys options when a stock has been moving more than its options imply. Cboe publishes real implied volatility going back years for {vol.symbols.length} funds and stocks, so this can be checked. It happened {vol.cheap.all.cases} times between {vol.from.slice(0, 4)} and {vol.to.slice(0, 4)}.</p>
        <div className="scroll"><table>
          <thead><tr><th>When options looked at least 10% cheap</th><th className="r">Cases</th><th className="r">Moved more than implied</th><th className="r">Average gain on a fair volatility bet</th><th className="r">t</th></tr></thead>
          <tbody>{([['Index funds', vol.cheap.funds], ['Single stocks', vol.cheap.stocks], ['Together', vol.cheap.all]] as const).map(([n, x]) => <tr key={n}><td>{n}</td><td className="r">{x.cases}</td><td className="r">{pct(x.won)}</td><td className="r">{signedPct(x.average, 0)}</td><td className="r">{num(x.t, 1)}</td></tr>)}</tbody>
        </table></div>
        <p className="prose">Big recent moves tend to calm down, and option prices already allow for that. So a positive expected profit on a volatility trade is probably the model’s mistake, not an opportunity. This tests the idea behind the trades, not each trade: past prices of individual options are not available.</p>
      </section>
      <section className="panel w12 stack">
        <h2>Live record</h2>
        {!t.since ? <p className="quiet">The first forecasts will be logged at the next mid-afternoon refresh. Results appear here as they come due, starting about three weeks later.</p> : (
          <>
            <p className="prose">Logging since {day(t.since, true)}. Each stock’s best directional trade and best volatility trade are logged as separate paper trades, because they rest on different ideas and one could hide the other.</p>
            <div className="scroll"><table>
              <thead><tr><th>Paper trades</th><th className="r">Open</th><th className="r">Closed</th><th className="r">No price at exit</th><th className="r">Won</th><th className="r">Average return on risk</th><th className="r">Predicted</th></tr></thead>
              <tbody>{t.kinds.map(k => <tr key={k.group ?? 'none'}><td>{KIND[k.group ?? 'none']}</td><td className="r">{k.open}</td><td className="r">{k.closed}</td><td className="r">{k.unresolved}</td><td className="r">{k.closed ? pct(k.winRate!) : 'n/a'}</td><td className="r">{k.closed ? signedPct(k.average!) : 'n/a'}</td><td className="r">{k.closed ? signedPct(k.expected!) : 'n/a'}</td></tr>)}</tbody>
            </table></div>
            {scored.length > 0 && (
              <table><thead><tr><th>Forecast length</th><th className="r">Scored</th><th className="r">Inside 50% range</th><th className="r">Inside 80% range</th></tr></thead>
                <tbody>{scored.map(f => <tr key={f.days}><td>{f.days} days</td><td className="r">{f.count}</td><td className="r">{pct(f.in50)}</td><td className="r">{pct(f.in80)}</td></tr>)}</tbody></table>
            )}
            {t.recent.length > 0 && (
              <div className="scroll"><table><thead><tr><th>Stock</th><th>Trade</th><th>Kind</th><th>Opened</th><th>Closed</th><th className="r">Result</th></tr></thead>
                <tbody>{t.recent.map((p, i) => <tr key={i}><td>{p.symbol}</td><td>{p.kind}</td><td>{KIND[p.group ?? 'none']}</td><td>{day(p.opened, true)}</td><td>{day(p.closed, true)}</td><td className="r">{p.profit === null ? 'No quote' : `${signedUsd(p.profit)} (${signedPct(p.returnOnRisk!)})`}</td></tr>)}</tbody></table></div>
            )}
            {!scored.length && !done && <p className="quiet">Nothing has come due yet.</p>}
          </>
        )}
      </section>
      <section className="panel w12 stack">
        <h2>How a recommendation is made</h2>
        <div className="prose stack">
          <p><strong>1. Simulate the price.</strong> {c.paths.toLocaleString()} Monte Carlo paths per holding period, with everyday volatility, sudden jumps and earnings reactions taken from the stock’s own history. The result is then blended {pct(c.volatility.impliedWeight)} toward the distribution that option prices imply through Black-Scholes, including skew.</p>
          <p><strong>2. Tilt the average.</strong> The average starts at the interest rate less dividends. Three inputs can move it, each capped as a share of the stock’s typical move over the period (σ): momentum {c.tilts.momentum.cap}σ (off by default), Graham value {c.tilts.value.cap}σ, news {c.tilts.news.cap}σ. Momentum and news fade with time, while value grows.</p>
          <p><strong>3. Price every trade.</strong> Black-Scholes revalues each option on the exit date across the simulated prices. Volatility expected to vanish after earnings is removed. Every option is first calibrated so that the market’s own view gives zero profit, so only a real disagreement counts as an edge.</p>
          <p><strong>4. Subtract costs and rank.</strong> Fills are assumed {pct(c.costs.slippage)} of the way from the middle to the worse side of the quote, plus ${c.costs.commissionPerContract} per contract each way. The balanced score is expected return on risk, less {c.ranking.tailWeight} × the share of risk lost in the worst 5% of outcomes, less {c.ranking.lossOddsWeight} × the chance of a loss.</p>
          <p><strong>Two kinds of trade.</strong> A trade that still makes money with every directional input removed is listed as a volatility trade: it is a bet that options are mispriced, not a view on the company. The rest are directional. A trade must be expected to return at least {pct(c.ranking.minReturnOnRisk)} of the money at risk.</p>
          <p><strong>Evergreen</strong> means a market value of at least ${c.evergreen.minMarketCap / 1e9} billion, a profit in every year Yahoo reports, a dividend, and three-year volatility of {pct(c.evergreen.maxVolatility)} or less.</p>
          <p><strong>Graham value</strong> is averaged EPS × (8.5 + 2 × growth) × 4.4 ÷ AAA bond yield. Growth is half the past rate, capped at {c.graham.maxGrowth}%. The bond yield is the 10-year Treasury plus {c.graham.aaaSpreadOverTreasury} point.</p>
        </div>
      </section>
      <section className="panel w12 stack">
        <h2>What to keep in mind</h2>
        <ul className="prose stack">
          <li>The caps and weights are judgment calls, not fitted results.</li>
          <li>Black-Scholes treats options as exercisable only at expiry. US stock options can be exercised early, which matters most for short calls near a dividend.</li>
          <li>Credit spreads and momentum crowding use ETF prices as stand-ins for data Yahoo does not carry.</li>
          <li>News is scored from headlines only, by a language model (FinBERT) that can misread them. Its effect has not been backtested.</li>
          <li>The market’s implied volatility is usually hard to beat. Treat a volatility edge with caution.</li>
          <li>Fed and CPI dates come from official calendars ({Object.entries(macro.sources).map(([k, u], i) => <span key={k}>{i > 0 && ', '}<a href={u}>{k}</a></span>)}), checked {day(macro.checked, true)}.</li>
        </ul>
      </section>
      </div></Sheet>
    </>
  )
}
