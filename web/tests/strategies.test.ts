import { describe, expect, it } from 'vitest'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { buildSurface } from '../src/engine/ivSurface.ts'
import { liquidContracts, toContract, type PricedLeg } from '../src/engine/pricing.ts'
import { breakevens, profitCurve, rank } from '../src/engine/ranking.ts'
import { presets, scenarioProfit } from '../src/engine/scenarios.ts'
import { buildCandidates, payoffBounds } from '../src/engine/strategies.ts'
import type { ModelConfig, Quote, Right, TickerData } from '../src/engine/types.ts'
import { ASOF, calm, cfg, chain, RATE, ticker } from './fixture.ts'

const surface = buildSurface(chain(100, () => 0.25), 100, RATE, 0, ASOF, null)
const expiry = surface.smiles[0].expiry
const leg = (right: Right, strike: number, qty: number): PricedLeg => {
  const rows = chain(100, () => 0.25)[0][right === 'call' ? 'c' : 'p']
  return { qty, contract: toContract(rows.find(r => r[0] === strike)!, right, expiry, surface)! }
}
/** Profit at expiry for a given entry price, in dollars per unit. */
const atExpiry = (legs: PricedLeg[], entry: number, s: number) => profitCurve({ legs, entry }, surface, [s], 24)[0]

describe('worked examples', () => {
  it('bull call spread 100/110 for 3.00', () => {
    const l = [leg('call', 100, 1), leg('call', 110, -1)]
    expect(payoffBounds(l)).toEqual({ min: 0, max: 10 })
    expect(atExpiry(l, 3, 120)).toBeCloseTo(700)
    expect(atExpiry(l, 3, 90)).toBeCloseTo(-300)
    expect(breakevens(l, surface, 3)[0]).toBeCloseTo(103, 1)
  })
  it('bull put spread 95/90 for 1.20 credit', () => {
    const l = [leg('put', 90, 1), leg('put', 95, -1)]
    expect(payoffBounds(l)).toEqual({ min: -5, max: 0 })
    expect(atExpiry(l, -1.2, 80)).toBeCloseTo(-380)
    expect(breakevens(l, surface, -1.2)[0]).toBeCloseTo(93.8, 1)
  })
  it('iron condor 90/95/105/110 for 1.50 credit', () => {
    const l = [leg('put', 90, 1), leg('put', 95, -1), leg('call', 110, 1), leg('call', 105, -1)]
    expect(payoffBounds(l)).toEqual({ min: -5, max: 0 })
    expect(atExpiry(l, -1.5, 100)).toBeCloseTo(150)
    const b = breakevens(l, surface, -1.5)
    expect(b[0]).toBeCloseTo(93.5, 1)
    expect(b[1]).toBeCloseTo(106.5, 1)
  })
  it('straddle 100 for 6.00 and butterfly 95/100/105', () => {
    const s = [leg('call', 100, 1), leg('put', 100, 1)]
    expect(payoffBounds(s)).toEqual({ min: 0, max: Infinity })
    expect(breakevens(s, surface, 6).map(x => Math.round(x))).toEqual([94, 106])
    expect(payoffBounds([leg('call', 95, 1), leg('call', 100, -2), leg('call', 105, 1)])).toEqual({ min: 0, max: 5 })
  })
  it('recognizes undefined risk', () => {
    expect(payoffBounds([leg('call', 100, -1)]).min).toBe(-Infinity)
  })
})

describe('candidates', () => {
  const all = buildCandidates(liquidContracts(chain(100, () => 0.25), surface, cfg.liquidity), 21, 100)
  it('cover every strategy, all with limited loss', () => {
    const kinds = new Set(all.map(c => c.kind))
    for (const k of ['Long call', 'Long put', 'LEAPS call', 'LEAPS put', 'Bull call spread', 'Bear put spread', 'Bull put spread',
      'Bear call spread', 'Iron condor', 'Long straddle', 'Long strangle', 'Call butterfly', 'Call calendar', 'Put calendar']) expect(kinds).toContain(k)
    for (const c of all) expect(payoffBounds(c.legs).min).toBeGreaterThan(-Infinity)
  })
  it('excludes illiquid contracts', () => {
    const bad: Quote[][] = [[[100, 0, 1, 9, 999]], [[100, 1, 2, 9, 999]], [[100, 3, 3.1, 9, 1]]]
    for (const c of bad) expect(liquidContracts([{ expiry, c, p: [] }], surface, cfg.liquidity)).toHaveLength(0)
  })
})

describe('ranking', () => {
  const run = (d: TickerData, c: ModelConfig = cfg, days = 21) => { const a = analyze(d, calm, c); return { a, f: forecast(d, a, calm, c, days), r: rank(d, a.surface, forecast(d, a, calm, c, days), c) } }
  it('finds no trade in a fairly priced market with no view', () => {
    const c = structuredClone(cfg)
    c.volatility.impliedWeight = 1
    for (const k of ['momentum', 'value', 'news'] as const) c.tilts[k].cap = 0
    for (const days of [21, 91, 365]) {
      const { r } = run(ticker(), c, days)
      expect(r.considered).toBeGreaterThan(20)
      expect(r.qualified).toHaveLength(0)
    }
  })
  it('buys upside when momentum is strong and labels the dependence', () => {
    const { r } = run(ticker({}, 0.0025))
    expect(r.qualified[0].outlook).toBe('bullish')
    expect(r.qualified[0].evNoView).toBeLessThan(r.qualified[0].ev)
  })
  it('sells volatility when options are far too expensive, buys it when too cheap', () => {
    const rich = run(ticker({ chain: chain(100, () => 0.45) })).r.qualified[0], cheap = run(ticker({ chain: chain(100, () => 0.12) })).r.qualified[0]
    expect(rich.greeks.vega).toBeLessThan(0)
    expect(cheap.greeks.vega).toBeGreaterThan(0)
  })
  it('keeps every result inside its stated limits', () => {
    for (const e of run(ticker({}, 0.002)).r.qualified) {
      expect(e.tailLoss).toBeLessThanOrEqual(e.maxLoss + 1e-6)
      expect(e.ev).toBeLessThan(e.maxProfit)
      expect(e.probProfit).toBeGreaterThan(0)
      expect(e.legs.every(l => l.contract.days >= 21)).toBe(true)
    }
  })
  it('handles an empty chain', () => {
    const { r } = run(ticker({ chain: [] }))
    expect(r).toMatchObject({ considered: 0, qualified: [], closest: null })
  })
  it('scenarios start near break-even and react the right way', () => {
    const { a, f, r } = run(ticker({}, 0.0025)), e = r.qualified[0]
    const now = scenarioProfit(e, a.surface, { price: 100, ivScale: 1, day: 0, rateShift: 0 })
    expect(Math.abs(now)).toBeLessThan(0.1 * e.maxLoss)
    const p = Object.fromEntries(presets(f, a.surface, 1, 21).map(x => [x.id, scenarioProfit(e, a.surface, x)]))
    expect(p.beat).toBeGreaterThan(p.miss)
  })
})
