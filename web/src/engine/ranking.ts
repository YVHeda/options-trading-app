import type { Greeks } from './blackScholes.ts'
import type { Forecast } from './forecast.ts'
import { carryTo, marketQuantiles, type Surface } from './ivSurface.ts'
import { addDays, clamp, daysBetween, mean } from './math.ts'
import { liquidContracts, valueAt, type Contract, type PricedLeg, type Shock } from './pricing.ts'
import { buildCandidates, levelOf, payoffBounds, type Candidate, type Level, type Outlook } from './strategies.ts'
import type { ModelConfig, TickerData } from './types.ts'

export type Goal = 'balanced' | 'return' | 'probability'
export type Group = 'directional' | 'volatility'
/** Personal limits. Applied before ranking, so affordable trades are never crowded out. */
export interface Limits { maxLoss: number | null; levels: Level[] }
/** Dollar figures are for one unit of the structure (100 shares per contract). */
export interface Evaluated {
  kind: string; outlook: Outlook; legs: PricedLeg[]
  /** Per share; positive = you pay (debit), negative = you receive (credit). */
  entry: number
  maxLoss: number; maxProfit: number
  ev: number; evError: number; returnOnRisk: number; probProfit: number
  /** Average loss in the worst 5% of outcomes. */
  tailLoss: number
  /** Expected value with the directional view halved, and removed. */
  evHalf: number; evNoView: number
  robustness: 'no view needed' | 'survives half' | 'needs forecast'
  /** Volatility trades profit without any view on direction, so they are listed apart. */
  group: Group
  breakevens: number[]
  greeks: Greeks
  exitDate: string; frontExpiry: string; holdDays: number
  scores: Record<Goal, number>
  warnings: string[]
}
export interface Ranking { horizonDays: number; considered: number; qualified: Evaluated[]; closest: Evaluated | null
  /** Combinations removed by personal limits. */
  blocked: number
  /** Contracts liquid enough to trade. */
  liquid: number
}

/** Averages sorted paths in equal-probability groups: far fewer revaluations, same distribution. */
export function bucket(sorted: Float64Array, n: number, scale: number): Float64Array {
  const out = new Float64Array(n), size = sorted.length / n
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * size), b = Math.floor((i + 1) * size)
    let s = 0
    for (let j = a; j < b; j++) s += sorted[j]
    out[i] = s / (b - a) * scale
  }
  return out
}

export type Valuer = (c: Contract) => Float64Array
const memo = (fn: Valuer): Valuer => {
  const m = new Map<Contract, Float64Array>()
  return c => { let v = m.get(c); if (!v) { v = fn(c); m.set(c, v) } return v }
}

/**
 * Everything is measured against the market's own distribution, under which each contract is
 * worth exactly today's mid. Without this, small smile-fitting errors look like profit.
 */
export function marketView(sf: Surface, day: number) {
  const x = marketQuantiles(sf, day), shift = carryTo(sf, day) - Math.log(mean(x.map(Math.exp)))
  const s = x.map(v => sf.spot * Math.exp(v + shift)), grow = Math.exp(sf.r * day / 365)
  const factors = new Map<Contract, number>()
  const value = memo(c => {
    const v = valueAt(c, sf, s, day), m = mean(v), k = m > 0 ? clamp(c.mid * grow / m, 0.75, 1.33) : 1
    factors.set(c, k)
    return v.map(y => y * k)
  })
  return {
    factor: (c: Contract) => { value(c); return factors.get(c)! },
    /** Dollars by which a whole structure would still look mispriced to the market itself. */
    bias: (legs: PricedLeg[]) => {
      const { min, max } = payoffBounds(legs), vals = legs.map(l => value(l.contract))
      let sum = 0
      for (let i = 0; i < s.length; i++) sum += clamp(legs.reduce((a, l, j) => a + l.qty * vals[j][i], 0), min, max)
      return (sum / s.length - grow * legs.reduce((a, l) => a + l.qty * l.contract.mid, 0)) * 100
    },
  }
}

export function entryPrice(legs: PricedLeg[], slippage: number): number {
  return legs.reduce((a, { contract: c, qty }) => a + qty * c.mid + Math.abs(qty) * slippage * c.half, 0)
}

/** Profit per unit in dollars for each simulated price, closing at the exit date after costs. */
export function profits(legs: PricedLeg[], value: Valuer, exitDay: number, cfg: ModelConfig['costs']): { pnl: Float64Array; entry: number; maxLoss: number; maxProfit: number } {
  const entry = entryPrice(legs, cfg.slippage), { min, max } = payoffBounds(legs)
  const count = legs.reduce((a, l) => a + Math.abs(l.qty), 0), fee = cfg.commissionPerContract * count
  const maxLoss = (entry - min) * 100 + fee, maxProfit = (max - entry) * 100 - fee
  const vals = legs.map(l => value(l.contract)), pnl = new Float64Array(vals[0].length)
  for (let i = 0; i < pnl.length; i++) {
    let v = 0, cost = 0
    legs.forEach((l, j) => {
      const x = vals[j][i]
      v += l.qty * x
      // Spreads tighten as an option nears zero, and nothing is paid to let one expire.
      if (l.contract.days > exitDay) cost += Math.abs(l.qty) * (cfg.slippage * Math.min(l.contract.half, 0.25 * x + 0.02) + cfg.commissionPerContract / 100)
    })
    const net = (Math.min(max, Math.max(min, v)) - entry - cost) * 100 - fee
    pnl[i] = Math.max(-maxLoss, net)
  }
  return { pnl, entry, maxLoss, maxProfit }
}

/** Prices where the position breaks even at its first expiry. */
export function breakevens(legs: PricedLeg[], sf: Surface, entry: number): number[] {
  const day = Math.min(...legs.map(l => l.contract.days)), n = 1200
  const s = Float64Array.from({ length: n + 1 }, (_, i) => sf.spot * (0.2 + 2.3 * i / n))
  const vals = legs.map(l => valueAt(l.contract, sf, s, day))
  const f = (i: number) => legs.reduce((a, l, j) => a + l.qty * vals[j][i], 0) - entry
  const out: number[] = []
  for (let i = 1; i <= n; i++) {
    const a = f(i - 1), b = f(i)
    if ((a < 0) !== (b < 0)) out.push(s[i - 1] + (s[i] - s[i - 1]) * a / (a - b))
  }
  return out
}

/** Interest forgone on a debit, or earned on a credit, while the position is open. */
export const financing = (entry: number, sf: Surface, days: number) => entry * 100 * (Math.exp(sf.r * days / 365) - 1)

/** Most one unit can lose, in dollars, including the commission to open it. */
export function riskOf(legs: PricedLeg[], costs: ModelConfig['costs']): number {
  return (entryPrice(legs, costs.slippage) - payoffBounds(legs).min) * 100 + costs.commissionPerContract * legs.reduce((a, l) => a + Math.abs(l.qty), 0)
}

function sane(entry: number, legs: PricedLeg[]): boolean {
  const { min, max } = payoffBounds(legs)
  if (!Number.isFinite(min) || entry - min < 0.05) return false
  // Skip spreads whose pricing leaves almost nothing to win: usually stale quotes.
  return max === Infinity || (max - entry) / (max - min) > 0.08
}

export function rank(d: TickerData, sf: Surface, f: Forecast, cfg: ModelConfig, limits?: Limits): Ranking {
  const contracts = liquidContracts(d.chain, sf, cfg.liquidity)
  const possible = buildCandidates(contracts, f.days, sf.spot).filter(c => sane(entryPrice(c.legs, cfg.costs.slippage), c.legs))
  const all = limits ? possible.filter(c => limits.levels.includes(levelOf(c.kind)) && (limits.maxLoss === null || riskOf(c.legs, cfg.costs) <= limits.maxLoss)) : possible
  const blocked = possible.length - all.length, liquid = contracts.length
  if (!all.length) return { horizonDays: f.days, considered: 0, qualified: [], closest: null, blocked, liquid }
  // Entry quotes belong to the spot they were quoted at, so the simulation starts there too.
  const scale = sf.spot / f.spot, tilt = f.tilts.momentum + f.tilts.value + f.tilts.news
  const market = marketView(sf, f.days)
  const grid = (n: number, view: number) => {
    const s = bucket(f.sim.terminal, n, scale * Math.exp((view - 1) * tilt))
    return memo(c => { const k = market.factor(c); return valueAt(c, sf, s, f.days).map(v => v * k) })
  }
  const coarse = grid(250, 1)
  const screened = all.map(c => {
    const p = profits(c.legs, coarse, f.days, cfg.costs), r = (mean(p.pnl) - financing(p.entry, sf, f.days) - market.bias(c.legs)) / p.maxLoss
    const win = p.pnl.reduce((a, x) => a + (x > 0 ? 1 : 0), 0) / p.pnl.length
    return { c, r, s: r - cfg.ranking.lossOddsWeight * (1 - win), win }
  })
  // Keep contenders for every ranking goal, then price those precisely.
  const keep = new Set<Candidate>()
  for (const key of ['r', 's', 'win'] as const)
    screened.filter(x => key !== 'win' || x.r > 0).sort((a, b) => b[key] - a[key]).slice(0, 40).forEach(x => keep.add(x.c))
  for (const kind of new Set(all.map(c => c.kind))) {
    const best = screened.filter(x => x.c.kind === kind).sort((a, b) => b.s - a.s)[0]
    keep.add(best.c)
  }
  const views = { full: grid(2000, 1), half: grid(2000, 0.5), none: grid(2000, 0) }
  const done = [...keep].map(c => evaluate(c, d, sf, f, cfg, views, market.bias(c.legs))).sort((a, b) => b.scores.balanced - a.scores.balanced)
  const qualified = done.filter(e => e.returnOnRisk >= cfg.ranking.minReturnOnRisk && e.ev > 1.64 * e.evError)
  return { horizonDays: f.days, considered: all.length, qualified, closest: qualified.length ? null : done[0] ?? null, blocked, liquid }
}

function evaluate(c: Candidate, d: TickerData, sf: Surface, f: Forecast, cfg: ModelConfig, views: Record<'full' | 'half' | 'none', Valuer>, bias: number): Evaluated {
  const { pnl, entry, maxLoss, maxProfit } = profits(c.legs, views.full, f.days, cfg.costs)
  const avg = mean(pnl), n = pnl.length, adjust = financing(entry, sf, f.days) + bias, ev = avg - adjust
  let win = 0, sq = 0
  for (const x of pnl) { if (x > 0) win++; sq += (x - avg) ** 2 }
  const worst = Float64Array.from(pnl).sort().subarray(0, Math.round(n * 0.05))
  const evOf = (v: Valuer) => mean(profits(c.legs, v, f.days, cfg.costs).pnl) - adjust
  const evHalf = evOf(views.half), evNoView = evOf(views.none)
  const returnOnRisk = ev / maxLoss, probProfit = win / n, tailLoss = -mean(worst)
  const g: Greeks = { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0 }
  for (const l of c.legs) for (const k of Object.keys(g) as (keyof Greeks)[]) g[k] += l.qty * l.contract.greeks[k] * 100
  const w = cfg.ranking
  return {
    kind: c.kind, outlook: c.outlook, legs: c.legs, entry, maxLoss, maxProfit, ev, returnOnRisk, probProfit, tailLoss, evHalf, evNoView,
    evError: Math.sqrt(sq / n / f.sim.terminal.length),
    group: evNoView > 0 ? 'volatility' : 'directional',
    robustness: evNoView > 0 ? 'no view needed' : evHalf > 0 ? 'survives half' : 'needs forecast',
    breakevens: breakevens(c.legs, sf, entry), greeks: g,
    exitDate: addDays(sf.asOf, f.days), frontExpiry: c.legs.map(l => l.contract.expiry).sort()[0], holdDays: f.days,
    scores: {
      balanced: returnOnRisk - w.tailWeight * tailLoss / maxLoss - w.lossOddsWeight * (1 - probProfit),
      return: returnOnRisk, probability: probProfit,
    },
    warnings: warnings(c, d, f, g),
  }
}

function warnings(c: Candidate, d: TickerData, f: Forecast, g: Greeks): string[] {
  const out: string[] = [], e = d.catalysts.nextEarnings, last = c.legs.map(l => l.contract.expiry).sort().at(-1)!
  if (e && daysBetween(d.asOf, e) >= 0 && e <= last) {
    const est = d.catalysts.earningsEstimated ? ' (estimated date)' : ''
    if (f.earnings.inside) {
      out.push(`Earnings on ${e}${est} fall inside the hold. Typical move: ±${(f.earnings.move * 100).toFixed(1)}%.`)
      if (g.vega > 0) out.push('Volatility usually drops right after earnings (IV crush), which hurts this position. The estimate includes that drop.')
    } else out.push(`Earnings on ${e}${est} come after the planned exit but before expiry. Holding longer changes the risk.`)
  }
  const ex = d.catalysts.exDividend, exit = addDays(d.asOf, f.days)
  if (ex && ex >= d.asOf.slice(0, 10) && ex <= exit && c.legs.some(l => l.qty < 0 && l.contract.right === 'call'))
    out.push(`The stock goes ex-dividend on ${ex}. A short call that is in the money may be assigned early.`)
  else if (c.legs.some(l => l.qty < 0 && Math.abs(l.contract.greeks.delta) > 0.6))
    out.push('A short leg is in the money and could be assigned early. Black-Scholes does not model that.')
  if (c.legs.some(l => l.contract.days <= f.days + 2) && c.legs.some(l => l.qty < 0))
    out.push('The planned exit is at expiry. Close before the bell to avoid assignment.')
  return out
}

/** Profit of the position at a set of prices on a given day, before exit costs. */
export function profitCurve(e: Pick<Evaluated, 'legs' | 'entry'>, sf: Surface, s: ArrayLike<number>, day: number, shock?: Shock): Float64Array {
  const out = new Float64Array(s.length).fill(-e.entry * 100)
  for (const l of e.legs) {
    const v = valueAt(l.contract, sf, s, day, shock)
    for (let i = 0; i < out.length; i++) out[i] += l.qty * v[i] * 100
  }
  return out
}
