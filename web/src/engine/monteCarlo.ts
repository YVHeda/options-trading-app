import { mean, normals, quantile, rng } from './math.ts'

export interface SimInput {
  spot: number; days: number
  /** Log growth of the average price over the whole horizon. */
  drift: number
  /** Annualized diffusion volatility, excluding jumps. */
  vol: number
  jumpsPerYear: number; jumpMean: number; jumpSd: number
  /** One-time jump, e.g. earnings: day offset and log standard deviation. */
  event: { day: number; sd: number } | null
  paths: number; seed: number
  /** Blend toward the option-implied distribution, matched rank by rank. */
  /** Also return every path at every step, in a fixed path order. Needed for exit rules. */
  keepPaths?: boolean
  market?: { weight: number; quantiles: (day: number) => Float64Array }
}
export interface SimResult {
  /** Final prices, sorted ascending. */
  terminal: Float64Array
  fan: { day: number; q: number[] }[]
  steps?: { day: number; price: Float64Array }[]
}
export const FAN_LEVELS = [0.025, 0.1, 0.25, 0.5, 0.75, 0.9, 0.975]

function blend(sorted: Float64Array, market: Float64Array, w: number) {
  const m = market.length, n = sorted.length, mid = mean(sorted)
  for (let p = 0; p < n; p++) {
    const at = (p + 0.5) / n * m - 0.5, a = Math.min(m - 2, Math.max(0, Math.floor(at))), f = Math.min(1, Math.max(0, at - a))
    sorted[p] = w * (market[a] + (market[a + 1] - market[a]) * f) + (1 - w) * (sorted[p] - mid)
  }
}

/** Merton jump-diffusion with antithetic draws. The mean is pinned to spot * exp(drift). */
export function simulate(i: SimInput): SimResult {
  const steps = Math.min(26, Math.max(1, Math.round(i.days))), half = Math.ceil(i.paths / 2), n = half * 2
  const u = rng(i.seed), z = normals(u), x = new Float64Array(n)
  const dt = i.days / 365 / steps, sd = i.vol * Math.sqrt(dt), pJump = 1 - Math.exp(-i.jumpsPerYear * dt)
  const fan = [{ day: 0, q: FAN_LEVELS.map(() => i.spot) }]
  let terminal = new Float64Array(n)
  const kept: NonNullable<SimResult['steps']> = []
  for (let k = 1; k <= steps; k++) {
    const day = i.days * k / steps, prev = i.days * (k - 1) / steps
    const event = i.event && i.event.day >= prev && i.event.day < day ? i.event.sd : 0
    for (let p = 0; p < half; p++) {
      const d = sd * z(), e = event ? event * z() : 0
      const j = u() < pJump ? i.jumpMean + i.jumpSd * z() : 0
      x[p] += d + e + j
      x[p + half] += j - d - e
    }
    // Pin the mean so sampling noise and convexity never masquerade as a forecast.
    const y = x.slice().sort()
    if (i.market && i.market.weight > 0) blend(y, i.market.quantiles(day), i.market.weight)
    const shift = i.drift * k / steps - Math.log(mean(y.map(Math.exp)))
    terminal = y.map(v => i.spot * Math.exp(v + shift))
    if (i.keepPaths) {
      // The blend works on sorted prices; hand each path back the price at its own rank.
      const order = Uint32Array.from(x, (_, p) => p).sort((a, b) => x[a] - x[b]), price = new Float64Array(n)
      order.forEach((p, rank) => { price[p] = terminal[rank] })
      kept.push({ day, price })
    }
    fan.push({ day, q: FAN_LEVELS.map(q => quantile(terminal, q)) })
  }
  return i.keepPaths ? { terminal, fan, steps: kept } : { terminal, fan }
}
