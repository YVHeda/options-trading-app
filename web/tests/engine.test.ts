import { describe, expect, it } from 'vitest'
import { greeks, impliedVol, price } from '../src/engine/blackScholes.ts'
import { analyze, forecast, tiltUnits } from '../src/engine/forecast.ts'
import { grahamValue } from '../src/engine/graham.ts'
import { buildSurface, dropStale, marketQuantiles, volAt } from '../src/engine/ivSurface.ts'
import { mean } from '../src/engine/math.ts'
import { simulate } from '../src/engine/monteCarlo.ts'
import { overreaction } from '../src/engine/signals.ts'
import type { ModelConfig } from '../src/engine/types.ts'
import { ASOF, calm, cfg, chain, RATE, ticker } from './fixture.ts'
import reference from './reference.json'

describe('Black-Scholes', () => {
  it('matches Hull’s textbook example', () => {
    expect(price('call', 42, 40, 0.5, 0.1, 0, 0.2)).toBeCloseTo(4.76, 2)
    expect(price('put', 42, 40, 0.5, 0.1, 0, 0.2)).toBeCloseTo(0.81, 2)
  })
  it.each(reference)('matches SciPy: $right $s/$k', x => {
    const right = x.right as 'call' | 'put'
    expect(price(right, x.s, x.k, x.t, x.r, x.q, x.v)).toBeCloseTo(x.price, 9)
    const g = greeks(right, x.s, x.k, x.t, x.r, x.q, x.v)
    for (const k of ['delta', 'gamma', 'vega', 'theta', 'rho'] as const) expect(g[k]).toBeCloseTo(x[k], 9)
    // Solvable only when the option has meaningful time value.
    if (x.vega > 1e-3) expect(impliedVol(right, x.price, x.s, x.k, x.t, x.r, x.q)!).toBeCloseTo(x.v, 5)
  })
  it('keeps put-call parity', () => {
    const c = price('call', 100, 110, 0.7, 0.05, 0.02, 0.3), p = price('put', 100, 110, 0.7, 0.05, 0.02, 0.3)
    expect(c - p).toBeCloseTo(100 * Math.exp(-0.014) - 110 * Math.exp(-0.035), 10)
  })
  it('refuses impossible prices', () => {
    expect(impliedVol('call', 1, 100, 50, 0.5, 0.05, 0)).toBeNull()
    expect(impliedVol('call', 0, 100, 100, 0.5, 0.05, 0)).toBeNull()
  })
})

describe('Monte Carlo', () => {
  const base = { spot: 100, days: 91, drift: RATE * 91 / 365, vol: 0.3, jumpsPerYear: 0, jumpMean: 0, jumpSd: 0, event: null, paths: 20000, seed: 1 }
  it('reproduces Black-Scholes prices when there are no tilts or jumps', () => {
    const { terminal } = simulate(base), t = 91 / 365
    for (const k of [85, 100, 115]) for (const right of ['call', 'put'] as const) {
      const pay = terminal.map(s => Math.max(right === 'call' ? s - k : k - s, 0)), m = mean(pay)
      const se = Math.sqrt(mean(pay.map(x => (x - m) ** 2)) / terminal.length)
      expect(Math.abs(m * Math.exp(-RATE * t) - price(right, 100, k, t, RATE, 0, 0.3))).toBeLessThan(3.5 * se)
    }
  })
  it('hits the requested mean exactly, with jumps and events', () => {
    const r = simulate({ ...base, drift: 0.02, jumpsPerYear: 4, jumpMean: -0.02, jumpSd: 0.08, event: { day: 30, sd: 0.07 } })
    expect(Math.log(mean(r.terminal) / 100)).toBeCloseTo(0.02, 10)
  })
  it('is repeatable, and events widen the range', () => {
    expect(simulate(base).terminal).toEqual(simulate(base).terminal)
    const w = (x: Float64Array) => x[19000] - x[1000]
    expect(w(simulate({ ...base, event: { day: 30, sd: 0.1 } }).terminal)).toBeGreaterThan(w(simulate(base).terminal))
  })
})

describe('volatility surface', () => {
  const smile = (k: number) => 0.25 - 0.15 * Math.log(k / 100)
  it('recovers the volatility used to build the chain', () => {
    const s = buildSurface(chain(100, smile, 0.02), 100, RATE, 0, ASOF, null)
    expect(s.smiles).toHaveLength(6)
    for (const k of [90, 100, 110]) expect(volAt(s, 100, k, 0, 90, 0)).toBeCloseTo(smile(k), 2)
    expect(s.smiles[2].skew25!).toBeGreaterThan(0)
  })
  it('implies a distribution that prices the same options', () => {
    const s = buildSurface(chain(100, smile, 0.02), 100, RATE, 0, ASOF, null), x = marketQuantiles(s, 90)
    for (const k of [90, 100, 110]) {
      const mc = mean(x.map(v => Math.max(100 * Math.exp(v) - k, 0))) * Math.exp(-RATE * 90 / 365)
      expect(mc).toBeCloseTo(price('call', 100, k, 90 / 365, RATE, 0, smile(k)), 0)
    }
  })
  it('implies a smooth distribution with no holes, even past the last strike', () => {
    const steep = (k: number) => 0.3 - 0.4 * Math.log(k / 100) + 0.6 * Math.log(k / 100) ** 2
    const x = marketQuantiles(buildSurface(chain(100, steep, 0.02), 100, RATE, 0, ASOF, null), 24)
    const gaps = Array.from(x.slice(1), (v, i) => v - x[i])
    // Away from the tails, neighbouring quantile gaps should change gradually.
    for (let i = 12; i < gaps.length - 12; i++) expect(gaps[i] / gaps[i - 1]).toBeLessThan(1.6)
  })
  it('finds the earnings move and drops it once earnings pass', () => {
    const move = 0.06, iv = (_: number, d: number) => Math.sqrt(0.04 + (d > 30 ? move ** 2 / (d / 365) : 0))
    const s = buildSurface(chain(100, iv, 0.01), 100, RATE, 0, ASOF, '2027-01-21')
    expect(s.earningsMove).toBeCloseTo(move, 2)
    expect(volAt(s, 100, 100, 35, 45, 0)).toBeCloseTo(0.2, 1)
    expect(volAt(s, 100, 100, 35, 45, 0)).toBeLessThan(volAt(s, 100, 100, 0, 45, 0))
  })
})

describe('tilts', () => {
  const extreme = (sign: number) => ({
    momentum: { score: sign * 50, parts: [] }, momentumScale: 1, news: sign * 50,
    graham: { applicable: true, marginOfSafety: sign > 0 ? 1e6 : -0.999999 } as never,
  })
  const both = structuredClone(cfg) as ModelConfig
  both.graham.bearishWeight = 1
  it('never exceed their caps', () => {
    for (const days of [1, 21, 60, 91, 200, 365, 700]) for (const sign of [1, -1]) {
      const t = tiltUnits(extreme(sign), days, both)
      for (const k of ['momentum', 'value', 'news'] as const) expect(Math.abs(t[k])).toBeLessThanOrEqual(cfg.tilts[k].cap + 1e-12)
    }
  })
  it('momentum leads early, value leads late', () => {
    const a = tiltUnits(extreme(1), 21, both), b = tiltUnits(extreme(1), 365, both)
    expect(a.value).toBe(0)
    expect(b.momentum).toBe(0)
    expect(b.value).toBeGreaterThan(0.2)
  })
  it('does not short a stock merely for lacking a margin of safety', () => {
    expect(Math.abs(tiltUnits(extreme(-1), 365, cfg).value)).toBe(0)
  })
  it('good news raises the forecast; missing scores leave it alone', () => {
    const item = (score: number | null) => [{ title: 'x', publisher: null, url: null, time: ASOF, score }]
    const run = (score: number | null) => { const d = ticker({ news: item(score) }); return forecast(d, analyze(d, calm, cfg), calm, cfg, 21) }
    expect(run(1).median).toBeGreaterThan(run(1).noNewsMedian)
    expect(run(-1).median).toBeLessThan(run(-1).noNewsMedian)
    expect(run(null).tilts.news).toBe(0)
  })
})

describe('Graham value', () => {
  const f = ticker().fundamentals, g = cfg.graham
  it('applies the revised formula', () => {
    const v = grahamValue({ ...f, annualEps: [['a', 6], ['b', 6], ['c', 6]] }, 100, 3.4, g, 'Industrials')
    expect(v.value).toBeCloseTo(6 * 8.5, 6)
    expect(v.number).toBeCloseTo(Math.sqrt(22.5 * 6 * 30), 6)
  })
  it('declines losses and REITs', () => {
    expect(grahamValue({ ...f, eps: -1 }, 100, 4, g, 'Energy').applicable).toBe(false)
    expect(grahamValue({ ...f, eps: null }, 100, 4, g, 'Energy').applicable).toBe(false)
    expect(grahamValue(f, 100, 4, g, 'Real Estate').applicable).toBe(false)
  })
})

it('flags an extreme move only when no earnings explain it', () => {
  const d = ticker(), c = [...d.closes], n = c.length
  for (let i = n - 10; i < n; i++) c[i] *= 1.25
  expect(overreaction(c, d.dates, [], cfg.overreaction).flagged).toBe(true)
  expect(overreaction(c, d.dates, [d.dates[n - 10]], cfg.overreaction).flagged).toBe(false)
  expect(overreaction(d.closes, d.dates, [], cfg.overreaction).flagged).toBe(false)
})

describe('stale quotes', () => {
  it('drops isolated outliers and keeps a normal skew', () => {
    const smile = [[165, 0.53], [180, 0.32], [185, 0.32], [190, 0.51], [200, 0.3], [215, 0.53], [230, 0.28], [250, 0.27], [270, 0.26]]
    expect(dropStale(smile.map(([strike, y]) => ({ strike, y }))).map(p => p.strike)).toEqual([180, 185, 200, 230, 250, 270])
    const steep = [60, 65, 70, 75, 80, 85, 90, 95, 100].map(strike => ({ strike, y: 0.3 + (100 - strike) * 0.006 }))
    expect(dropStale(steep)).toHaveLength(9)
  })
})
