import { clamp, correlation, logReturns, mean, stdev } from './math.ts'
import { momentum } from './signals.ts'
import type { MarketData, Series } from './types.ts'

export interface RegimePart { id: string; label: string; value: string; score: number; note: string }
export interface Regime {
  /** -1 = risk-off, +1 = risk-on */
  score: number
  /** 0..1, how far into risk-off */
  riskOff: number
  /** 0..1 */
  crowding: number
  parts: RegimePart[]
  vixCurve: { label: string; days: number; value: number }[]
  breadth50: number; breadth200: number
  /** short is a decimal rate; ten is in percent, as Graham's formula expects */
  rates: { short: number; ten: number }
}

const last = (s: Series) => s.closes[s.closes.length - 1]

/** Change in a log price ratio over n days, in units of its own typical n-day change. */
function relativeZ(a: Series, b: Series, n: number) {
  const m = new Map(b.dates.map((d, i) => [d, b.closes[i]]))
  const x = a.dates.flatMap((d, i) => (m.has(d) ? [Math.log(a.closes[i] / m.get(d)!)] : []))
  const steps = x.slice(1).map((v, i) => v - x[i])
  return (x[x.length - 1] - x[x.length - 1 - n]) / (stdev(steps) * Math.sqrt(n) || 1)
}

export function assessRegime(m: MarketData, universe: { closes: number[] }[]): Regime {
  const s = m.series, vix = last(s.vix)
  const above = (n: number) => mean(universe.map(u => (u.closes[u.closes.length - 1] > mean(u.closes.slice(-n)) ? 1 : 0)))
  const b50 = above(50), b200 = above(200)
  const rank = mean(s.vix.closes.map(c => (c < vix ? 1 : 0)))
  const slope = last(s.vix3m) / vix - 1
  const equal = relativeZ(s.rsp, s.spy, 63), high = relativeZ(s.hyg, s.ief, 21), grade = relativeZ(s.lqd, s.ief, 21)
  const pc = m.putCall.volume

  const leaders = universe.map(u => ({ c: u.closes, m: momentum(u.closes).score })).sort((a, b) => b.m - a.m).slice(0, 10)
    .map(u => logReturns(u.c.slice(-64)))
  const pairs: number[] = []
  for (let i = 0; i < leaders.length; i++) for (let j = 0; j < i; j++) pairs.push(correlation(leaders[i], leaders[j]))
  const corr = mean(pairs), mtum = relativeZ(s.mtum, s.spy, 63)
  const crowding = 0.5 * clamp(corr / 0.6, 0, 1) + 0.5 * clamp((mtum + 0.5) / 2.5, 0, 1)

  const pct = (x: number) => `${Math.round(x * 100)}%`
  const sd = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1).replace('-', '−')} sd`
  const parts: (RegimePart & { w: number })[] = [
    { id: 'vix', w: 0.25, label: 'VIX level', value: vix.toFixed(1), score: 1 - 2 * rank, note: `Higher than ${pct(rank)} of the last two years` },
    { id: 'term', w: 0.25, label: 'VIX term structure', value: `${slope >= 0 ? '+' : ''}${(slope * 100).toFixed(0).replace('-', '−')}%`, score: clamp(slope / 0.15, -1, 1), note: slope >= 0 ? '3-month VIX above spot VIX: calm' : 'Inverted: near-term stress' },
    { id: 'breadth', w: 0.2, label: 'Market breadth', value: `${pct(b50)} / ${pct(b200)}`, score: clamp(((b50 + b200) / 2 - 0.5) * 2.5 + 0.2 * equal, -1, 1), note: 'Tracked stocks above their 50 / 200-day average' },
    { id: 'credit', w: 0.2, label: 'Credit spreads (ETF proxy)', value: sd(high), score: clamp((0.7 * high + 0.3 * grade) / 2, -1, 1), note: 'High-yield bonds vs Treasuries over one month' },
    { id: 'pc', w: 0.1, label: 'SPY put/call volume', value: pc === null ? 'n/a' : pc.toFixed(2), score: pc === null ? 0 : clamp((1.3 - pc) / 0.6, -1, 1), note: 'Above about 1.3 means heavy hedging' },
    { id: 'crowding', w: 0, label: 'Momentum crowding (proxy)', value: pct(crowding), score: 0, note: `Leader correlation ${corr.toFixed(2).replace('-', '−')}; momentum ETF vs SPY ${sd(mtum)}. Only weakens the momentum input` },
  ]
  const score = parts.reduce((a, p) => a + p.score * p.w, 0)
  const curve: [string, number, string][] = [['9 day', 9, 'vix9d'], ['30 day', 30, 'vix'], ['3 month', 91, 'vix3m'], ['6 month', 182, 'vix6m']]
  return {
    score, riskOff: clamp(-score, 0, 1), crowding, breadth50: b50, breadth200: b200,
    parts: parts.map(({ w: _w, ...p }) => p),
    vixCurve: curve.map(([label, days, k]) => ({ label, days, value: last(s[k]) })),
    rates: { short: last(s.irx) / 100, ten: last(s.tnx) },
  }
}
