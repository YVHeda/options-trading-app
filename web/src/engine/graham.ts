import { clamp } from './math.ts'
import type { Fundamentals, ModelConfig } from './types.ts'

export interface GrahamValue {
  applicable: boolean; reason?: string
  normalizedEps: number; growth: number; bondYield: number
  /** EPS x (8.5 + 2g) x 4.4 / Y */
  value: number
  /** sqrt(22.5 x EPS x book value), Graham's defensive ceiling */
  number: number | null
  /** value / price - 1; positive means the stock trades below value */
  marginOfSafety: number
}

export function grahamValue(
  f: Fundamentals, price: number, treasury10y: number, cfg: ModelConfig['graham'], sector: string,
): GrahamValue {
  const bondYield = treasury10y + cfg.aaaSpreadOverTreasury
  const none = (reason: string): GrahamValue =>
    ({ applicable: false, reason, normalizedEps: 0, growth: 0, bondYield, value: 0, number: null, marginOfSafety: 0 })
  if (sector === 'Fund') return none('Funds have no earnings of their own to value')
  if (sector === 'Real Estate') return none('Earnings understate REIT cash flow, so the formula does not fit')
  if (f.reportsIn) return none(`The company reports in ${f.reportsIn}, so its earnings do not line up with a dollar price`)
  if (f.eps === null || f.eps <= 0) return none('Trailing earnings are negative or missing')
  const annual = f.annualEps.map(e => e[1]).filter((x): x is number => x !== null)
  const recent = annual.slice(-3)
  // Graham advised averaging several years so one good or bad year does not set the value.
  const eps = recent.length ? (f.eps + recent.reduce((a, b) => a + b, 0) / recent.length) / 2 : f.eps
  if (eps <= 0) return none('Average earnings are negative')
  const first = annual[0], end = annual[annual.length - 1], years = annual.length - 1
  const past = years >= 2 && first > 0 && end > 0 ? ((end / first) ** (1 / years) - 1) * 100 : 5
  // Half weight on past growth: high growth rarely persists.
  const growth = clamp(past / 2, 0, cfg.maxGrowth)
  const value = eps * (8.5 + 2 * growth) * 4.4 / bondYield
  return {
    applicable: true, normalizedEps: eps, growth, bondYield, value,
    number: f.bookValue !== null && f.bookValue > 0 ? Math.sqrt(22.5 * eps * f.bookValue) : null,
    marginOfSafety: value / price - 1,
  }
}
