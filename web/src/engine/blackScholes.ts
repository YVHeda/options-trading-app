import type { Right } from './types.ts'

export const pdf = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI)

/** Normal CDF, Hart (1968) via West (2005); accurate to about 1e-15. */
export function cdf(x: number): number {
  const z = Math.abs(x)
  let c = 0
  if (z <= 37) {
    const e = Math.exp(-z * z / 2)
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688
      n = n * z + 6.37396220353165; n = n * z + 33.912866078383; n = n * z + 112.079291497871
      n = n * z + 221.213596169931; n = n * z + 220.206867912376
      let d = 8.83883476483184e-2 * z + 1.75566716318264
      d = d * z + 16.064177579207; d = d * z + 86.7807322029461; d = d * z + 296.564248779674
      d = d * z + 637.333633378831; d = d * z + 793.826512519948; d = d * z + 440.413735824752
      c = e * n / d
    } else {
      c = e / (z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))) / 2.506628274631
    }
  }
  return x > 0 ? 1 - c : c
}

/** Black-Scholes-Merton price. t in years, r and q continuous. */
export function price(right: Right, s: number, k: number, t: number, r: number, q: number, v: number): number {
  if (t <= 0) return Math.max(right === 'call' ? s - k : k - s, 0)
  const df = Math.exp(-r * t), dq = Math.exp(-q * t)
  if (v <= 0) return Math.max(right === 'call' ? s * dq - k * df : k * df - s * dq, 0)
  const sd = v * Math.sqrt(t), d1 = (Math.log(s / k) + (r - q) * t) / sd + sd / 2, d2 = d1 - sd
  return right === 'call' ? s * dq * cdf(d1) - k * df * cdf(d2) : k * df * cdf(-d2) - s * dq * cdf(-d1)
}

export interface Greeks { delta: number; gamma: number; vega: number; theta: number; rho: number }

/** Vega and rho are per 1 percentage point; theta is per calendar day. */
export function greeks(right: Right, s: number, k: number, t: number, r: number, q: number, v: number): Greeks {
  if (t <= 0 || v <= 0) {
    const itm = right === 'call' ? s > k : s < k
    return { delta: itm ? (right === 'call' ? 1 : -1) : 0, gamma: 0, vega: 0, theta: 0, rho: 0 }
  }
  const rt = Math.sqrt(t), df = Math.exp(-r * t), dq = Math.exp(-q * t)
  const d1 = (Math.log(s / k) + (r - q + v * v / 2) * t) / (v * rt), d2 = d1 - v * rt
  const sign = right === 'call' ? 1 : -1
  return {
    delta: sign * dq * cdf(sign * d1),
    gamma: dq * pdf(d1) / (s * v * rt),
    vega: s * dq * pdf(d1) * rt / 100,
    theta: (-s * dq * pdf(d1) * v / (2 * rt) - sign * r * k * df * cdf(sign * d2) + sign * q * s * dq * cdf(sign * d1)) / 365,
    rho: sign * k * t * df * cdf(sign * d2) / 100,
  }
}

/** Implied volatility by bisection. Null when the price is outside no-arbitrage bounds. */
export function impliedVol(right: Right, target: number, s: number, k: number, t: number, r: number, q: number): number | null {
  if (t <= 0 || !(target > 0)) return null
  let lo = 0.01, hi = 4
  if (target <= price(right, s, k, t, r, q, lo) || target >= price(right, s, k, t, r, q, hi)) return null
  for (let i = 0; i < 60 && hi - lo > 1e-9; i++) {
    const m = (lo + hi) / 2
    if (price(right, s, k, t, r, q, m) < target) lo = m; else hi = m
  }
  return (lo + hi) / 2
}
