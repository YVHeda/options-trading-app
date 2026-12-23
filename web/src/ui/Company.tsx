import type { TickerData } from '../engine/types.ts'
import { big, pct, signedPct, usd } from './format.ts'

/** Plain reading of a put/call ratio. Single stocks usually sit below 1, because more calls than puts trade. */
export const readPutCall = (x: number) =>
  x > 1.2 ? 'More puts than calls: traders are hedging or bearish.' : x > 0.7 ? 'Puts and calls are close to balanced.' : 'More calls than puts: traders lean bullish.'

export function Company({ d }: { d: TickerData }) {
  const f = d.fundamentals, cur = f.reportsIn, money = (x?: number | null) => (x == null ? 'n/a' : big(x, cur)), fund = d.sector === 'Fund'
  const change = (x?: number | null) => (x == null ? 'n/a' : signedPct(x)), share = (x?: number | null, n = 1) => (x == null ? 'n/a' : pct(x, n))
  const years = (f.annualRevenue ?? []).slice(-4).map(([date, revenue]) => ({ year: date.slice(0, 4), revenue, income: f.annualIncome?.find(i => i[0] === date)?.[1] ?? null }))
  const span = f.low52 && f.high52 ? `${usd(f.low52)} to ${usd(f.high52)}` : 'n/a'
  const facts: [string, string][] = fund ? [
    ['Fund size', f.assets == null ? 'n/a' : big(f.assets)], ['Yearly fee', share(f.expenseRatio, 2)], ['Yield', share(f.dividendYield)], ['52-week range', span],
  ] : [
    ['Market value', f.marketCap == null ? 'n/a' : big(f.marketCap)], ['Revenue, last 12 months', money(f.revenue)], ['Revenue growth', change(f.revenueGrowth)],
    ['Profit, last 12 months', money(f.netIncome)], ['Profit margin', share(f.margin)], f.freeCashFlow == null ? ['Return on equity', share(f.roe)] : ['Free cash flow', money(f.freeCashFlow)],
    ['Price / earnings', f.pe?.toFixed(1) ?? 'n/a'], ['Dividend yield', share(f.dividendYield)], ['Paid out of earnings', share(f.payout, 0)],
    ['Cash', money(f.cash)], ['Debt', money(f.debt)], ['52-week range', span],
  ]
  const { volume, openInterest } = d.putCall
  return (
    <>
      <section className="panel w8">
        <h2>{fund ? 'Fund' : 'Financial'} summary</h2>
        {cur && <p className="quiet small">Statements are in {cur}. Market value and prices are in US dollars.</p>}
        <dl className="stat facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>
      <section className="panel w4 stack">
        <h2>Put/call ratio</h2>
        {volume === null && openInterest === null ? <p className="quiet">No option activity to measure.</p> : <>
          <dl className="stat two">
            <div><dt>Latest session</dt><dd>{volume?.toFixed(2) ?? 'n/a'}</dd></div>
            <div><dt>Open contracts</dt><dd>{openInterest?.toFixed(2) ?? 'n/a'}</dd></div>
          </dl>
          <p className="small quiet">{readPutCall((volume ?? openInterest)!)} It is shown for context and does not change the forecast.</p>
        </>}
        {years.length > 1 && <table className="years">
          <thead><tr><th>Year</th><th className="r">Revenue</th><th className="r">Profit</th></tr></thead>
          <tbody>{years.map(y => <tr key={y.year}><td>{y.year}</td><td className="r">{money(y.revenue)}</td><td className={`r${(y.income ?? 0) < 0 ? ' loss' : ''}`}>{money(y.income)}</td></tr>)}</tbody>
        </table>}
      </section>
    </>
  )
}
