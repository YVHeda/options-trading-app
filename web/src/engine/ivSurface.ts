import { cdf, greeks, impliedVol, pdf } from './blackScholes.ts'
import { clamp, daysBetween, median } from './math.ts'
import type { ChainExpiry, Quote, Right } from './types.ts'

export interface Smile {
  expiry: string; days: number; t: number
  /** Carry implied by put-call parity, so calls and puts agree on the forward. */
  q: number
  /** iv = atm + skew x + curve (sqrt(x^2 + bend^2) - bend): curved near the money, straight in the wings. */
  atm: number; skew: number; curve: number; bend: number; xMin: number; xMax: number
  points: { strike: number; iv: number; right: Right }[]
  /** 25-delta put IV minus 25-delta call IV (0.05 = 5 volatility points). */
  skew25: number | null
}
export interface Surface {
  spot: number; r: number; asOf: string; smiles: Smile[]
  /** Half a day earlier for pre-market reports, so same-day expiries include the move. */
  earningsDays: number | null
  /** One standard deviation of the earnings-day log move implied by the term structure. */
  earningsMove: number
}

const mid = (q: Quote) => (q[1] + q[2]) / 2

function parityCarry(e: ChainExpiry, s: number, t: number, r: number, qBase: number): number {
  const puts = new Map(e.p.map(p => [p[0], p]))
  const both = e.c.filter(c => c[1] > 0 && (puts.get(c[0])?.[1] ?? 0) > 0)
    .sort((a, b) => Math.abs(a[0] - s) - Math.abs(b[0] - s)).slice(0, 5)
  if (both.length < 2) return qBase
  const fwd = median(both.map(c => c[0] + Math.exp(r * t) * (mid(c) - mid(puts.get(c[0])!))))
  if (!(fwd > 0)) return qBase
  // Bid/ask noise can dominate for short expiries; limit the forward to 1.5% from theory.
  const theory = s * Math.exp((r - qBase) * t)
  return r - Math.log(clamp(fwd, theory * 0.985, theory * 1.015) / s) / t
}

const wing = (x: number, bend: number) => Math.hypot(x, bend) - bend

/** Weighted least squares for iv = a + b x + c wing(x), for one bend. */
function fitBend(pts: { x: number; y: number; w: number }[], bend: number): [number, number, number] {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]
  for (const { x, y, w } of pts) {
    const b = [1, x, wing(x, bend)]
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) m[i][j] += w * b[i] * b[j]
      m[i][3] += w * b[i] * y
    }
  }
  for (let i = 0; i < 3; i++) {
    let p = i
    for (let j = i + 1; j < 3; j++) if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j
    const swap = m[i]
    m[i] = m[p]
    m[p] = swap
    if (Math.abs(m[i][i]) < 1e-12) return [median(pts.map(a => a.y)), 0, 0]
    for (let j = 0; j < 3; j++) {
      if (j === i) continue
      const f = m[j][i] / m[i][i]
      for (let k = i; k < 4; k++) m[j][k] -= f * m[i][k]
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]]
}

/** Tries a range of bends and keeps the one closest to the quotes. */
function fitSmile(pts: { x: number; y: number; w: number }[]) {
  const reach = Math.max(...pts.map(p => Math.abs(p.x)))
  let best = { atm: 0, skew: 0, curve: 0, bend: 1 }, least = Infinity
  for (const share of [0.1, 0.2, 0.35, 0.6, 1, 2]) {
    const bend = share * reach, [atm, skew, curve] = fitBend(pts, bend)
    const miss = pts.reduce((a, p) => a + p.w * (p.y - atm - skew * p.x - curve * wing(p.x, bend)) ** 2, 0)
    if (miss < least) { least = miss; best = { atm, skew, curve, bend } }
  }
  return best
}

const xOf = (k: number, fwd: number, t: number) => Math.log(k / fwd) / Math.sqrt(t)

function smileIv(m: Smile, x: number): number {
  // Past the last quoted strike the smile levels off gradually. A hard stop would put a kink in
  // the smile, which shows up as a hole in the implied price distribution.
  const w = 0.35 * (m.xMax - m.xMin) || 1
  const c = x > m.xMax ? m.xMax + w * Math.tanh((x - m.xMax) / w) : x < m.xMin ? m.xMin - w * Math.tanh((m.xMin - x) / w) : x
  return Math.max(0.03, m.atm + m.skew * c + m.curve * wing(c, m.bend))
}

/** Drops quotes whose volatility is far from the strikes around them: those are stale, not informative. */
export function dropStale<T extends { strike: number; y: number }>(pts: T[]): T[] {
  const s = [...pts].sort((a, b) => a.strike - b.strike)
  if (s.length < 5) return s
  return s.filter((p, i) => {
    const from = clamp(i - 2, 0, s.length - 5), near = median(s.slice(from, from + 5).map(q => q.y))
    return p.y < near * 1.3 && p.y > near / 1.3
  })
}

export function buildSurface(
  chain: ChainExpiry[], spot: number, r: number, divYield: number, asOf: string, nextEarnings: string | null, beforeOpen = false,
): Surface {
  const smiles: Smile[] = []
  for (const e of chain) {
    const days = daysBetween(asOf, e.expiry)
    if (days < 5) continue
    const t = days / 365, q = parityCarry(e, spot, t, r, divYield), fwd = spot * Math.exp((r - q) * t)
    let pts: { x: number; y: number; w: number; strike: number; right: Right }[] = []
    for (const [rows, right] of [[e.p, 'put'], [e.c, 'call']] as [Quote[], Right][]) {
      for (const row of rows) {
        const [k, bid, ask] = row
        // Out-of-the-money options carry the cleanest volatility signal.
        if (bid <= 0 || (right === 'put' ? k > fwd : k <= fwd)) continue
        const m = mid(row), iv = impliedVol(right, m, spot, k, t, r, q)
        if (!iv || iv > 2.5 || (ask - bid) / m > 0.6) continue
        const vega = greeks(right, spot, k, t, r, q, iv).vega
        pts.push({ x: xOf(k, fwd, t), y: iv, w: vega / (ask - bid + 0.01), strike: k, right })
      }
    }
    pts = dropStale(pts)
    if (pts.length < 5) continue
    const { atm, skew, curve, bend } = fitSmile(pts)
    if (!(atm > 0.03 && atm < 2.5)) continue
    const near25 = (right: Right) => {
      const best = pts.filter(p => p.right === right)
        .map(p => ({ iv: p.y, d: Math.abs(Math.abs(greeks(right, spot, p.strike, t, r, q, p.y).delta) - 0.25) }))
        .sort((a, b) => a.d - b.d)[0]
      return best && best.d < 0.1 ? best.iv : null
    }
    const p25 = near25('put'), c25 = near25('call')
    smiles.push({
      expiry: e.expiry, days, t, q, atm, skew, curve, bend,
      xMin: Math.min(...pts.map(p => p.x)), xMax: Math.max(...pts.map(p => p.x)),
      points: pts.sort((a, b) => a.strike - b.strike).map(p => ({ strike: p.strike, iv: p.y, right: p.right })),
      skew25: p25 !== null && c25 !== null ? p25 - c25 : null,
    })
  }
  smiles.sort((a, b) => a.days - b.days)
  const ed = nextEarnings ? daysBetween(asOf, nextEarnings) - (beforeOpen ? 0.5 : 0) : -1
  const surface: Surface = { spot, r, asOf, smiles, earningsDays: ed >= 0 ? ed : null, earningsMove: 0 }
  surface.earningsMove = impliedEarningsMove(surface)
  return surface
}

/** Splits the variance step across the earnings date from ordinary variance. */
function impliedEarningsMove(s: Surface): number {
  if (s.earningsDays === null) return 0
  const w = s.smiles.map(m => ({ t: m.t, days: m.days, w: m.atm ** 2 * m.t }))
  const i = w.findIndex(m => m.days > s.earningsDays!)
  if (i < 0 || i + 1 >= w.length) return 0
  const before = i > 0 ? w[i - 1] : { t: 0, w: 0 }
  const after = w[i], later = w[Math.min(i + 2, w.length - 1)]
  const base = Math.max(0, (later.w - after.w) / (later.t - after.t))
  const jump = after.w - before.w - base * (after.t - before.t)
  return Math.sqrt(clamp(jump, 0, Math.min(0.15 ** 2, 0.85 * after.w)))
}

const hasEarnings = (s: Surface, days: number) => s.earningsDays !== null && days > s.earningsDays

/** At-the-money total variance to a given day, including the earnings step. */
export function totalVariance(s: Surface, days: number): number {
  if (!s.smiles.length || days <= 0) return 0
  const j = s.earningsMove ** 2
  let d0 = 0, w0 = 0, base = -1
  for (const m of s.smiles) {
    const w1 = Math.max(w0 + 1e-7, m.atm ** 2 * m.t - (hasEarnings(s, m.days) ? j : 0))
    if (days <= m.days) { base = w0 + (w1 - w0) * (days - d0) / (m.days - d0); break }
    d0 = m.days
    w0 = w1
  }
  if (base < 0) base = w0 * days / d0
  return base + (hasEarnings(s, days) ? j : 0)
}
export const atmVol = (s: Surface, days: number) => Math.sqrt(totalVariance(s, days) / (days / 365))

/** Log growth of the option-implied forward to a given day (rates less dividends). */
export function carryTo(s: Surface, days: number): number {
  let d0 = 0, c0 = 0
  for (const m of s.smiles) {
    const c1 = (s.r - m.q) * m.t
    if (days <= m.days) return c0 + (c1 - c0) * (days - d0) / (m.days - d0)
    d0 = m.days
    c0 = c1
  }
  return d0 ? c0 * days / d0 : s.r * days / 365
}
/** Dividend yield between two days that is consistent with the implied forwards. */
export const forwardYield = (s: Surface, from: number, to: number) =>
  s.r - (carryTo(s, to) - carryTo(s, from)) / ((to - from) / 365)

export const MARKET_NODES = 401
/**
 * The distribution option prices imply for a given day (Breeden-Litzenberger on the smile).
 * Returns log(price / spot) at evenly spaced probabilities.
 */
export function marketQuantiles(sf: Surface, day: number): Float64Array {
  const t = day / 365, c = carryTo(sf, day), sd = Math.sqrt(totalVariance(sf, day)), n = 1000
  const q = forwardYield(sf, 0, day), out = new Float64Array(MARKET_NODES)
  const vol = (k: number) => volAt(sf, sf.spot, sf.spot * Math.exp(k), 0, day, q) * Math.sqrt(t)
  const ks: number[] = [], ps: number[] = []
  for (let i = 0; i <= n; i++) {
    const k = c + sd * (-10 + 20 * i / n), h = sd * 0.01, v = vol(k), slope = (vol(k + h) - vol(k - h)) / (2 * h)
    const d2 = (c - k) / v - v / 2
    // P(S < K) from the slope of the call price in strike, including the smile's own slope.
    ks.push(k)
    ps.push(clamp(cdf(-d2) + pdf(d2) * slope, 0, 1))
  }
  // Probabilities must rise with price. Work outward from the middle, where quotes are best, so a
  // poor fit far out cannot set a floor under everything nearer.
  for (let i = n / 2 - 1; i >= 0; i--) ps[i] = Math.min(ps[i], ps[i + 1])
  for (let i = n / 2 + 1; i <= n; i++) ps[i] = Math.max(ps[i], ps[i - 1])
  let i = 1
  for (let j = 0; j < MARKET_NODES; j++) {
    const p = (j + 0.5) / MARKET_NODES
    while (i < n && ps[i] < p) i++
    const w = ps[i] > ps[i - 1] ? clamp((p - ps[i - 1]) / (ps[i] - ps[i - 1]), 0, 1) : 1
    out[j] = ks[i - 1] + (ks[i] - ks[i - 1]) * w
  }
  return out
}

/** Smile shape at a tenor, relative to its own at-the-money level. */
function shape(s: Surface, days: number, x: number): number {
  const m = s.smiles
  let i = m.findIndex(a => a.days >= days)
  if (i < 0) i = m.length - 1
  const hi = m[i], lo = m[Math.max(0, i - 1)]
  const f = hi === lo ? 1 : clamp((days - lo.days) / (hi.days - lo.days), 0, 1)
  return (smileIv(lo, x) - lo.atm) * (1 - f) + (smileIv(hi, x) - hi.atm) * f
}

/**
 * Volatility for an option expiring on day `expDays`, seen from day `day` with the stock at `s`.
 * The level is the forward variance between the two dates, so an earnings event that has
 * passed drops out (IV crush) and one still ahead stays in. The smile moves with the stock.
 */
export function volAt(sf: Surface, s: number, k: number, day: number, expDays: number, q: number): number {
  const left = expDays - day
  if (left <= 0) return 0
  const level0 = atmVol(sf, expDays)
  const fwdVar = (totalVariance(sf, expDays) - totalVariance(sf, day)) / (left / 365)
  const level = day <= 0 ? level0 : clamp(Math.sqrt(Math.max(fwdVar, 0)), level0 * 0.5, level0 * 1.8)
  const t = left / 365, x = xOf(k, s * Math.exp((sf.r - q) * t), t)
  return Math.max(0.03, level + shape(sf, left, x))
}
