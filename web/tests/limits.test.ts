import { describe, expect, it } from 'vitest'
import { testExits } from '../src/engine/exits.ts'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { grahamValue } from '../src/engine/graham.ts'
import { rank, riskOf, type Limits } from '../src/engine/ranking.ts'
import { levelOf, type Level } from '../src/engine/strategies.ts'
import { tagOf } from '../src/engine/tags.ts'
import type { TickerData } from '../src/engine/types.ts'
import { calm, cfg, chain, ticker } from './fixture.ts'

const run = (d: TickerData, limits?: Limits, days = 21) => {
  const a = analyze(d, calm, cfg), f = forecast(d, a, calm, cfg, days)
  return { a, f, r: rank(d, a.surface, f, cfg, limits) }
}
const every: Level[] = ['long', 'spread', 'multi', 'calendar'], up = () => ticker({}, 0.0025)

describe('personal limits', () => {
  it('only offers trades inside the loss limit, and still finds affordable ones', () => {
    const free = run(up()).r, tight = run(up(), { maxLoss: 150, levels: every }).r
    expect(Math.max(...free.qualified.map(e => e.maxLoss))).toBeGreaterThan(150)
    expect(tight.qualified.length).toBeGreaterThan(0)
    for (const e of tight.qualified) {
      expect(e.maxLoss).toBeLessThanOrEqual(150)
      expect(riskOf(e.legs, cfg.costs)).toBeCloseTo(e.maxLoss, 8)
    }
    expect(tight.considered + tight.blocked).toBe(free.considered)
  })
  it('only offers approved trade types', () => {
    const { r } = run(up(), { maxLoss: null, levels: ['spread'] })
    expect(r.qualified.length).toBeGreaterThan(0)
    expect(r.qualified.every(e => levelOf(e.kind) === 'spread')).toBe(true)
    expect(run(up(), { maxLoss: null, levels: [] }).r).toMatchObject({ considered: 0, qualified: [] })
  })
  it('maps every strategy to an approval level', () => {
    expect(['Long call', 'LEAPS put', 'Long straddle', 'Bull put spread', 'Iron condor', 'Call butterfly', 'Put calendar'].map(levelOf))
      .toEqual(['long', 'long', 'long', 'spread', 'multi', 'multi', 'calendar'])
  })
})

it('separates volatility trades from directional ones', () => {
  const cheap = run(ticker({ chain: chain(100, () => 0.12) })).r.qualified
  expect(cheap.some(e => e.group === 'volatility')).toBe(true)
  for (const e of [...cheap, ...run(up()).r.qualified]) expect(e.group === 'volatility').toBe(e.evNoView > 0)
})

describe('exit rules', () => {
  it('holding matches the ranked estimate, and rules do what they say', () => {
    const { a, f, r } = run(up()), e = r.qualified[0], { results: [hold, near, far, stop, both], checkEvery } = testExits(e, a.surface, f, cfg)
    expect(checkEvery).toBe(1)
    expect(Math.abs(hold.ev - e.ev) / e.maxLoss).toBeLessThan(0.05)
    expect(hold.averageDays).toBeCloseTo(21)
    expect(hold.gain).toBe(0)
    expect(near.averageDays).toBeLessThan(far.averageDays)
    expect(near.probProfit).toBeGreaterThan(hold.probProfit)
    expect(both.averageDays).toBeLessThan(stop.averageDays)
    expect(stop.tailLoss).toBeLessThanOrEqual(hold.tailLoss * 1.01)
    for (const x of [near, far, stop, both]) expect(x.ev - hold.ev).toBeCloseTo(x.gain, 6)
  })
  it('finds no free lunch in a fairly priced market', () => {
    const c = structuredClone(cfg)
    c.volatility.impliedWeight = 1
    c.costs = { slippage: 0, commissionPerContract: 0 }
    for (const k of ['momentum', 'value', 'news'] as const) c.tilts[k].cap = 0
    const d = ticker(), a = analyze(d, calm, c), f = forecast(d, a, calm, c, 21), e = rank(d, a.surface, f, c).closest ?? rank(d, a.surface, f, c).qualified[0]
    for (const x of testExits(e, a.surface, f, c).results) expect(Math.abs(x.ev) / e.maxLoss).toBeLessThan(0.04)
  })
})

describe('unusual tickers', () => {
  it('gives a price forecast without options', () => {
    const { f, r } = run(ticker({ chain: [] }), undefined, 91)
    expect(f.range80[0]).toBeLessThan(f.median)
    expect(f.range80[1]).toBeGreaterThan(f.median)
    expect(r).toMatchObject({ qualified: [], liquid: 0 })
  })
  it('does not value funds or mix currencies', () => {
    const f = ticker().fundamentals
    expect(grahamValue({ ...f, eps: null }, 100, 4, cfg.graham, 'Fund').reason).toMatch(/Funds/)
    expect(grahamValue({ ...f, reportsIn: 'TWD' }, 100, 4, cfg.graham, 'Technology').reason).toMatch(/TWD/)
  })
  it('tags evergreen companies by rule', () => {
    const f = { ...ticker().fundamentals, dividendRate: 2 }, tag = (o: object, v = 0.2, sector = 'Industrials') => tagOf(ticker({ sector, fundamentals: { ...f, ...o } }), v, cfg.evergreen)
    expect(tag({})).toBe('Evergreen')
    expect(tag({}, 0.4)).toBe('Cyclical or growth')
    expect(tag({ dividendRate: 0 })).toBe('Cyclical or growth')
    expect(tag({ annualEps: [['a', 1], ['b', -1], ['c', 2]] })).toBe('Cyclical or growth')
    expect(tag({}, 0.2, 'Fund')).toBe('Fund')
  })
})
