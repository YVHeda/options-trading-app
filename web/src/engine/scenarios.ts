import type { Forecast } from './forecast.ts'
import type { Surface } from './ivSurface.ts'
import { profitCurve, type Evaluated } from './ranking.ts'

export interface Scenario { price: number; ivScale: number; day: number; rateShift: number }
export interface Preset extends Scenario { id: string; label: string; note: string }

export const scenarioProfit = (e: Evaluated, sf: Surface, s: Scenario) =>
  profitCurve(e, sf, [s.price], s.day, { ivScale: s.ivScale, rateShift: s.rateShift })[0]

/** Named what-ifs, sized to this stock's own earnings move and market sensitivity. */
export function presets(f: Pick<Forecast, 'earnings'>, sf: Surface, beta: number | null, maxDay: number): Preset[] {
  const s = sf.spot, b = Math.max(0.5, beta ?? 1)
  const move = Math.max(f.earnings.historical ?? f.earnings.implied, 0.02)
  const ed = sf.earningsDays
  const inside = ed !== null && Math.ceil(ed) + 1 <= maxDay
  const day = inside ? Math.ceil(ed) + 1 : Math.min(7, maxDay)
  // When earnings are inside the window the surface already removes the event's volatility.
  const crush = inside ? 1 : 0.85
  const pct = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(0)}%`
  const make = (id: string, label: string, dp: number, ivScale: number, d: number, extra = ''): Preset =>
    ({ id, label, price: s * (1 + dp), ivScale, day: d, rateShift: 0, note: `Stock ${dp === 0 ? 'unchanged' : pct(dp)}${ivScale === 1 ? '' : `, IV ${pct(ivScale - 1)}`}, day ${d}${extra}` })
  const week = Math.min(5, maxDay)
  return [
    make('beat', inside ? 'Earnings beat' : 'Earnings-sized jump', move, crush, day, inside ? ', event IV gone' : ''),
    make('miss', inside ? 'Earnings miss' : 'Earnings-sized drop', -move, crush, day, inside ? ', event IV gone' : ''),
    make('vix', 'VIX spike', -0.04 * b, 1.35, week),
    make('selloff', 'Market selloff', -0.1 * b, 1.6, Math.min(10, maxDay)),
    make('crush', 'IV crush', 0, 0.75, week),
    make('flat', 'Nothing happens', 0, 1, maxDay),
  ]
}

/** Profit for every price (columns) and IV scale (rows) on one day. */
export function heatmap(e: Evaluated, sf: Surface, prices: number[], ivScales: number[], day: number, rateShift: number): number[][] {
  return ivScales.map(ivScale => [...profitCurve(e, sf, prices, day, { ivScale, rateShift })])
}
