import { daysBetween, logReturns, mean, median, stdev } from './math.ts'
import type { ModelConfig, NewsItem } from './types.ts'

export interface Momentum { score: number; parts: { label: string; ret: number; z: number }[] }

/** Average of volatility-adjusted trailing returns, each squashed to [-1, 1]. */
export function momentum(closes: number[]): Momentum {
  const n = closes.length - 1
  const vol = stdev(logReturns(closes.slice(-253)))
  const windows: [string, number, number][] = [
    ['1 month', 21, 0], ['3 months', 63, 0], ['6 months', 126, 0], ['12 months, skipping last', 252, 21],
  ]
  const parts = windows.filter(([, back]) => n >= back).map(([label, back, skip]) => {
    const ret = Math.log(closes[n - skip] / closes[n - back])
    return { label, ret: Math.exp(ret) - 1, z: vol ? ret / (vol * Math.sqrt(back - skip)) : 0 }
  })
  return { score: mean(parts.map(p => Math.tanh(p.z / 1.5))), parts }
}

/**
 * Graham-style overreaction: an extreme move with no earnings report behind it.
 * "Fundamentals unchanged" is approximated as "no earnings released during the move".
 */
export function overreaction(closes: number[], dates: string[], pastEarnings: string[], cfg: ModelConfig['overreaction']) {
  const n = closes.length - 1, back = cfg.lookbackDays
  const vol = stdev(logReturns(closes.slice(-253 - back, -back)))
  const z = vol ? Math.log(closes[n] / closes[n - back]) / (vol * Math.sqrt(back)) : 0
  const reported = pastEarnings.some(d => d >= dates[n - back] && d <= dates[n])
  return { z, reported, flagged: Math.abs(z) >= cfg.z && !reported }
}

/** Recency-weighted average headline score, shrunk toward zero when there are few headlines. */
export function newsScore(news: NewsItem[], asOf: string, halfLife: number): number {
  let s = 0, w = 0
  for (const n of news) {
    if (n.score === null) continue
    const age = Math.max(0, (Date.parse(asOf) - Date.parse(n.time)) / 86400000)
    if (age > 14) continue
    const k = 0.5 ** (age / halfLife)
    s += k * n.score
    w += k
  }
  return s / (w + 1)
}

export interface VolHistory {
  ewma: number; year: number; long: number
  jumpsPerYear: number; jumpMean: number; jumpSd: number
  earningsMove: number | null; earningsCount: number
}

/** Realized volatility and jumps, with earnings-day moves separated out. */
export function volHistory(closes: number[], dates: string[], pastEarnings: string[]): VolHistory {
  const r = logReturns(closes)
  const drop = new Set<number>(), moves: number[] = []
  for (const e of pastEarnings) {
    const i = dates.findIndex(d => d >= e)
    if (i < 1 || i > r.length) continue
    // Reports land before the open or after the close; the larger of the two days is the reaction.
    const a = i - 1, b = i < r.length ? i : a
    const pick = Math.abs(r[b]) > Math.abs(r[a]) ? b : a
    drop.add(pick)
    moves.push(r[pick])
  }
  const clean = r.filter((_, i) => !drop.has(i)), recent = clean.slice(-756)
  const center = median(recent), robust = 1.4826 * median(recent.map(x => Math.abs(x - center)))
  const jumps = recent.filter(x => Math.abs(x) > 4.5 * robust)
  let v = stdev(clean.slice(-60)) ** 2
  for (const x of clean.slice(-60)) v = 0.94 * v + 0.06 * x * x
  const ann = Math.sqrt(252)
  return {
    ewma: Math.sqrt(v) * ann, year: stdev(clean.slice(-252)) * ann, long: stdev(recent) * ann,
    jumpsPerYear: jumps.length / (recent.length / 252),
    // Shrink the average jump toward zero: a handful of events says little about direction.
    jumpMean: jumps.length ? mean(jumps) * jumps.length / (jumps.length + 10) : 0,
    jumpSd: jumps.length > 2 ? stdev(jumps) : 4.5 * robust,
    earningsMove: moves.length >= 4 ? Math.sqrt(mean(moves.map(m => m * m))) : null, earningsCount: moves.length,
  }
}

/** Blends recent and long-run volatility; recent matters less the further out we look. */
export function realizedForecast(h: VolHistory, days: number): number {
  const a = Math.exp(-days / 90)
  return Math.sqrt(a * (0.5 * h.ewma ** 2 + 0.5 * h.year ** 2) + (1 - a) * (0.4 * h.year ** 2 + 0.6 * h.long ** 2))
}

export const inWindow = (asOf: string, date: string | null, days: number) => {
  if (!date) return false
  const d = daysBetween(asOf, date)
  return d >= 0 && d < days
}
