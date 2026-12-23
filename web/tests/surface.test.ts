import { expect, it } from 'vitest'
import { marketQuantiles, totalVariance, volAt } from '../src/engine/ivSurface.ts'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { calm, cfg, chain, ticker } from './fixture.ts'

/** SPY's skew in December 2026: puts get steadily dearer the further out they go, in a straight line, not a curve. */
const index = (k: number, days: number) => { const x = Math.log(k / 100) / Math.sqrt(days / 365); return x < 0 ? 0.135 - 0.29 * x : Math.max(0.11, 0.135 - 0.1 * x) }
const like = () => ticker({ chain: chain(100, index, 0.02, [17, 24, 31, 38, 59, 87, 115, 177, 360]) }, 0, 0.15)

it('follows index options far below the price', () => {
  const d = like(), sf = analyze(d, calm, cfg).surface
  for (const m of sf.smiles.filter(m => m.days > 25)) for (const p of m.points) if (p.strike < 90) expect(Math.abs(volAt(sf, 100, p.strike, 0, m.days, m.q) - p.iv)).toBeLessThan(0.015)
})

it('does not turn a small fitting error far out into a crash risk', () => {
  const d = like(), a = analyze(d, calm, cfg), q = marketQuantiles(a.surface, 91), sd = Math.sqrt(totalVariance(a.surface, 91))
  expect(q[4] / sd).toBeGreaterThan(-4)
  for (let i = 1; i < q.length; i++) expect(q[i]).toBeGreaterThanOrEqual(q[i - 1])
  const low = forecast(d, a, calm, cfg, 91).sim.fan.map(p => p.q[0])
  for (let i = 4; i < low.length; i++) expect(Math.abs(low[i] - low[i - 1])).toBeLessThan(2)
})
