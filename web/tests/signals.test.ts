import { describe, expect, it } from 'vitest'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { addDays, stdev } from '../src/engine/math.ts'
import { rank } from '../src/engine/ranking.ts'
import { assessRegime } from '../src/engine/regime.ts'
import { inWindow, newsScore } from '../src/engine/signals.ts'
import { statusOf } from '../src/engine/summary.ts'
import type { TickerData } from '../src/engine/types.ts'
import { ASOF, calm, cfg, market, ticker } from './fixture.ts'

const qualified = (d: TickerData) => { const a = analyze(d, calm, cfg); return rank(d, a.surface, forecast(d, a, calm, cfg, 21), cfg).qualified }
const today = ASOF.slice(0, 10)

describe('market regime', () => {
  const part = (id: string, m = market()) => assessRegime(m, [ticker()]).parts.find(p => p.id === id)!.score
  it('reads a high VIX as risk-off and a low one as risk-on', () => {
    expect(part('vix', market({ vix: 45, vix3m: 45 }))).toBeLessThan(-0.9)
    expect(part('vix', market({ vix: 8, vix3m: 8 }))).toBeGreaterThan(0.9)
  })
  it('reads an inverted VIX curve as risk-off and a rising one as risk-on', () => {
    expect(part('term', market({ vix: 20, vix3m: 16 }))).toBe(-1)
    expect(part('term', market({ vix: 20, vix3m: 24 }))).toBe(1)
  })
  it('turns stress into a lower score and a wider forecast', () => {
    const stress = assessRegime(market({ vix: 45, vix3m: 35 }), [ticker()]), quiet = assessRegime(market({ vix: 8, vix3m: 10 }), [ticker()])
    expect(stress.score).toBeLessThan(quiet.score)
    expect(stress.riskOff).toBeGreaterThan(0)
    const width = (r: typeof stress) => { const d = ticker(), f = forecast(d, analyze(d, r, cfg), r, cfg, 21); return f.range80[1] - f.range80[0] }
    expect(width(stress)).toBeGreaterThan(width({ ...stress, riskOff: 0 }))
  })
})

describe('earnings and news windows', () => {
  it('counts earnings inside the hold only', () => {
    expect([-1, 1, 20, 21, 22].map(n => inWindow(ASOF, addDays(today, n), 21))).toEqual([false, true, true, false, false])
    expect(inWindow(ASOF, null, 21)).toBe(false)
  })
  it('fades headlines and drops them after two weeks', () => {
    const at = (n: number) => [{ title: 'x', publisher: null, url: null, time: new Date(Date.parse(ASOF) - n * 86400000).toISOString(), score: 1 }]
    expect(newsScore(at(0), ASOF, 2)).toBeCloseTo(0.5)
    expect(newsScore(at(13), ASOF, 2)).toBeGreaterThan(0)
    expect(newsScore(at(13), ASOF, 2)).toBeLessThan(newsScore(at(1), ASOF, 2))
    expect(newsScore(at(15), ASOF, 2)).toBe(0)
  })
})

it('does not count price jumps twice', () => {
  const d = ticker({ chain: [] }), n = d.closes.length
  // One 9% move every 60 days, alternating direction.
  for (let i = 60, s = 1; i < n; i += 60, s = -s) for (let j = i; j < n; j++) d.closes[j] *= Math.exp(0.09 * s)
  const a = analyze(d, calm, cfg), f = forecast(d, a, calm, cfg, 91)
  expect(a.hist.jumpsPerYear).toBeGreaterThan(2)
  const simulated = stdev(f.sim.terminal.map(Math.log)) / Math.sqrt(91 / 365)
  expect(simulated / f.vol.realized).toBeGreaterThan(0.95)
  expect(simulated / f.vol.realized).toBeLessThan(1.05)
})

it('removes the whole directional view, not half of it, before calling a trade a volatility trade', () => {
  const calls = qualified(ticker({}, 0.0025)).filter(e => e.kind === 'Long call')
  expect(calls.length).toBeGreaterThan(0)
  for (const e of calls) expect((e.ev - e.evNoView) / (e.ev - e.evHalf)).toBeGreaterThan(1.5)
})

describe('trade warnings', () => {
  const soon = addDays(today, 10), bull = (over: object) => qualified(ticker({ catalysts: { ...ticker().catalysts, ...over } }, 0.0025))
  const said = (list: ReturnType<typeof bull>, text: string) => list.filter(e => e.warnings.some(w => w.includes(text)))
  it('says when earnings fall inside the hold, or after it but before expiry', () => {
    const inside = bull({ nextEarnings: soon }), later = bull({ nextEarnings: addDays(today, 30) })
    expect(inside.length).toBeGreaterThan(0)
    expect(said(inside, `Earnings on ${soon}`)).toHaveLength(inside.length)
    expect(said(inside, '(estimated date)')).toHaveLength(inside.length)
    const long = later.filter(e => e.legs.some(l => l.contract.days >= 30))
    expect(long.length).toBeGreaterThan(0)
    expect(said(later, 'come after the planned exit')).toEqual(long)
  })
  it('warns of early assignment on short calls near a dividend, and never without a short leg', () => {
    const list = bull({ exDividend: soon }), short = list.filter(e => e.legs.some(l => l.qty < 0 && l.contract.right === 'call'))
    expect(short.length).toBeGreaterThan(0)
    expect(said(list, 'goes ex-dividend')).toEqual(short)
    expect(said(list, 'assign').every(e => e.legs.some(l => l.qty < 0))).toBe(true)
  })
})

it('warns about old data by its age, not only by what the last run reported', () => {
  const days = ['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23']
  expect(statusOf('daily', '2026-12-22T17:00:00Z', days)).toBe('daily')
  expect(statusOf('daily', '2026-12-21T17:00:00Z', days)).toBe('stale')
  expect(statusOf('fresh', '2026-12-18T17:00:00Z', days)).toBe('stale')
  expect(statusOf('stale', '2026-12-23T17:00:00Z', days)).toBe('stale')
  expect(statusOf(undefined, '2026-12-23T17:00:00Z', days)).toBe('stale')
  // Friday's data is not old on Monday morning.
  expect(statusOf('daily', '2026-12-18T17:00:00Z', days.slice(0, 2))).toBe('daily')
})
