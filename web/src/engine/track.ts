import { addDays, mean } from './math.ts'
import type { Leg, ModelConfig, TickerData } from './types.ts'

/** Forecast bounds are stored as multiples of the price that day, so splits do not matter. */
export interface LogLine {
  date: string; symbol: string; price: number; iv30: number | null; putCall: number | null
  forecasts: Record<string, { median: number; r50: [number, number]; r80: [number, number] }>
}
export interface OpenPick { symbol: string; opened: string; exit: string; kind: string; legs: Leg[]; entry: number; maxLoss: number; expected: number; group?: 'directional' | 'volatility' }
export interface ClosedPick extends OpenPick { closed: string; profit: number | null; returnOnRisk: number | null }
export interface ForecastScore { days: number; count: number; in50: number; in80: number }
export interface PickSummary { open: number; closed: number; unresolved: number; winRate: number | null; average: number | null; expected: number | null }

/** Closes a pick at today's quotes with the same cost rules used to open it. Null = try again later. */
export function closePick(p: OpenPick, d: TickerData, today: string, costs: ModelConfig['costs']): ClosedPick | null {
  const live = d.chainAsOf.slice(0, 10) === today
  let value = 0
  for (const l of p.legs) {
    if (l.expiry < today) {
      const i = d.dates.findLastIndex(x => x <= l.expiry)
      const s = d.closes[i]
      value += l.qty * Math.max(l.right === 'call' ? s - l.strike : l.strike - s, 0)
      continue
    }
    const q = live ? d.chain.find(e => e.expiry === l.expiry)?.[l.right === 'call' ? 'c' : 'p'].find(r => r[0] === l.strike) : undefined
    if (!q) return today > addDays(p.exit, 7) ? { ...p, closed: today, profit: null, returnOnRisk: null } : null
    const mid = (q[1] + q[2]) / 2, half = (q[2] - q[1]) / 2
    value += l.qty * mid - Math.abs(l.qty) * costs.slippage * half
  }
  const contracts = p.legs.reduce((a, l) => a + Math.abs(l.qty), 0)
  const profit = Math.max(-p.maxLoss, (value - p.entry) * 100 - 2 * contracts * costs.commissionPerContract)
  return { ...p, closed: today, profit, returnOnRisk: profit / p.maxLoss }
}

export function scoreForecasts(log: LogLine[], all: TickerData[], horizons: number[]): ForecastScore[] {
  const by = new Map(all.map(d => [d.symbol, d]))
  return horizons.map(days => {
    const hits50: number[] = [], hits80: number[] = []
    for (const l of log) {
      const d = by.get(l.symbol), f = l.forecasts[days]
      if (!d || !f) continue
      const i = d.dates.indexOf(l.date), due = addDays(l.date, days), j = d.dates.findIndex(x => x >= due)
      if (i < 0 || j < 0) continue
      const got = d.closes[j] / d.closes[i]
      hits50.push(got >= f.r50[0] && got <= f.r50[1] ? 1 : 0)
      hits80.push(got >= f.r80[0] && got <= f.r80[1] ? 1 : 0)
    }
    return { days, count: hits50.length, in50: mean(hits50), in80: mean(hits80) }
  })
}

export function summarizePicks(open: OpenPick[], closed: ClosedPick[]): PickSummary {
  const done = closed.filter(c => c.returnOnRisk !== null)
  return {
    open: open.length, closed: done.length, unresolved: closed.length - done.length,
    winRate: done.length ? mean(done.map(c => (c.profit! > 0 ? 1 : 0))) : null,
    average: done.length ? mean(done.map(c => c.returnOnRisk!)) : null, expected: done.length ? mean(done.map(c => c.expected)) : null,
  }
}
