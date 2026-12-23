import { price } from '../src/engine/blackScholes.ts'
import { addDays, normals, rng } from '../src/engine/math.ts'
import type { Regime } from '../src/engine/regime.ts'
import type { ChainExpiry, MarketData, ModelConfig, Quote, TickerData } from '../src/engine/types.ts'
import config from '../../config/model.json'

/** Momentum is off by default; tests switch it on so its math stays covered. */
export const cfg = structuredClone(config) as unknown as ModelConfig
cfg.tilts.momentum.enabled = true
export const ASOF = '2026-12-22T19:00:00+00:00', RATE = 0.04
export const calm: Regime = {
  score: 0, riskOff: 0, crowding: 0, parts: [], vixCurve: [], breadth50: 0.5, breadth200: 0.5, rates: { short: RATE, ten: 4.4 },
}
export function chain(spot: number, iv: (k: number, days: number) => number, spread = 0.04, days = [24, 45, 90, 180, 365, 730]): ChainExpiry[] {
  return days.map(d => {
    const side = (right: 'call' | 'put') => {
      const rows: Quote[] = []
      for (let k = spot * 0.6; k <= spot * 1.5; k += spot * 0.025) {
        const p = price(right, spot, k, d / 365, RATE, 0, iv(k, d))
        if (p > 0.05) rows.push([+k.toFixed(4), p - spread / 2, p + spread / 2, 100, 1000])
      }
      return rows
    }
    return { expiry: addDays(ASOF, d), c: side('call'), p: side('put') }
  })
}
export function ticker(over: Partial<TickerData> = {}, dailyDrift = 0, vol = 0.25): TickerData {
  const z = normals(rng(7)), n = 900, r = Array.from({ length: n }, () => z() * vol / Math.sqrt(252))
  const m = r.reduce((a, b) => a + b, 0) / n
  let p = 100
  const closes = r.map(x => (p *= Math.exp(x - m + dailyDrift))), last = closes[n - 1]
  return {
    symbol: 'TST', name: 'Test Co', sector: 'Industrials', industry: null, asOf: ASOF, price: 100, prevClose: 100,
    dates: closes.map((_, i) => addDays(ASOF, i - n + 1)), closes: closes.map(c => c * 100 / last),
    fundamentals: {
      eps: 6, forwardEps: 7, annualEps: [['2023', 5], ['2024', 5.5], ['2025', 6]], bookValue: 30, debtToEquity: 50,
      currentRatio: 1.5, dividendRate: 0, marketCap: 1e11, pe: 16, pb: 3, beta: 1, roe: 0.2,
    },
    catalysts: { nextEarnings: null, beforeOpen: false, earningsEstimated: true, pastEarnings: [], exDividend: null },
    news: [], sentimentSource: 'finbert', chain: chain(100, () => vol), chainAsOf: ASOF, chainSpot: 100,
    putCall: { volume: 1, openInterest: 1 }, ...over,
  }
}
/** Two years of quiet markets ending at the given VIX levels. */
export function market({ vix = 16, vix3m = 18 } = {}): MarketData {
  const n = 500, z = normals(rng(3)), dates = Array.from({ length: n }, (_, i) => addDays(ASOF, i - n + 1))
  const flat = (level: number, wobble = 0.005) => ({ dates, closes: dates.map(() => level * Math.exp(wobble * z())) })
  const ending = (last: number) => { const s = flat(16, 0.1); s.closes[n - 1] = last; return s }
  return {
    asOf: ASOF, stale: false, putCall: { volume: 1, openInterest: 1 },
    series: {
      vix9d: ending(vix), vix: ending(vix), vix3m: ending(vix3m), vix6m: ending(vix3m), irx: flat(4), tnx: flat(4.4),
      ...Object.fromEntries(['spy', 'rsp', 'hyg', 'lqd', 'ief', 'mtum'].map(k => [k, flat(100)])),
    },
  }
}
