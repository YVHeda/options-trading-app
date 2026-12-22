import { grahamValue, type GrahamValue } from './graham.ts'
import { atmVol, buildSurface, carryTo, marketQuantiles, type Surface } from './ivSurface.ts'
import { clamp, daysBetween, interp, mean, quantile } from './math.ts'
import { simulate, type SimInput, type SimResult } from './monteCarlo.ts'
import type { Regime } from './regime.ts'
import {
  inWindow, momentum, newsScore, overreaction, realizedForecast, volHistory, type Momentum, type VolHistory,
} from './signals.ts'
import type { ModelConfig, TickerData } from './types.ts'

export interface Tilts { momentum: number; value: number; news: number }
export interface Analysis {
  surface: Surface; momentum: Momentum; over: ReturnType<typeof overreaction>
  graham: GrahamValue; news: number; hist: VolHistory; momentumScale: number
}
export interface Forecast {
  days: number; spot: number
  /** One-sigma log move over the horizon. */
  sigma: number
  /** Interest less dividends over the horizon, in log-return terms. */
  carry: number
  /** Each tilt in log-return terms; with carry they sum to the drift. */
  tilts: Tilts
  /** Annualized, including any earnings move inside the horizon. */
  vol: { forecast: number; realized: number; implied: number }
  earnings: { inside: boolean; move: number; implied: number; historical: number | null }
  sim: SimResult
  /** What the simulation was given, so exit rules can replay it path by path. */
  input: SimInput
  mean: number; median: number; noNewsMedian: number; probUp: number
  range50: [number, number]; range80: [number, number]; range95: [number, number]
}

export function analyze(d: TickerData, regime: Regime, cfg: ModelConfig): Analysis {
  const m = momentum(d.closes), over = overreaction(d.closes, d.dates, d.catalysts.pastEarnings, cfg.overreaction)
  let scale = 1 - 0.4 * regime.crowding
  if (m.score > 0) scale *= 1 - 0.5 * regime.riskOff
  // Only a move in the direction of the momentum signal is an overreaction of that signal.
  if (over.flagged && Math.sign(over.z) === Math.sign(m.score)) scale *= 1 - cfg.overreaction.shrink
  return {
    // Quotes may be older than the price, so solve volatility with the spot they were quoted at.
    surface: buildSurface(d.chain, d.chainSpot, regime.rates.short, d.fundamentals.dividendRate / d.price, d.chainAsOf, d.catalysts.nextEarnings, d.catalysts.beforeOpen),
    momentum: m, over, momentumScale: scale,
    graham: grahamValue(d.fundamentals, d.price, regime.rates.ten, cfg.graham, d.sector),
    news: newsScore(d.news, d.asOf, cfg.newsHalfLifeDays),
    hist: volHistory(d.closes, d.dates, d.catalysts.pastEarnings),
  }
}

/** Each tilt in sigma units, always within its cap. */
export function tiltUnits(
  a: Pick<Analysis, 'momentum' | 'momentumScale' | 'graham' | 'news'>, days: number, cfg: ModelConfig,
): Tilts {
  const unit = (k: keyof Tilts, s: number) => !cfg.tilts[k].enabled ? 0 : cfg.tilts[k].cap * interp(cfg.tilts[k].weightByDays, days) * clamp(s, -1, 1)
  // Graham used value to decide what to buy, not what to short: with no margin of safety the
  // tilt is scaled by bearishWeight (0 by default) instead of betting on a fall.
  const gap = Math.tanh(Math.log(1 + a.graham.marginOfSafety) / 0.5)
  const valueUnit = unit('value', gap > 0 ? gap : gap * cfg.graham.bearishWeight)
  return {
    momentum: unit('momentum', a.momentum.score * a.momentumScale),
    value: a.graham.applicable ? valueUnit : 0,
    news: unit('news', a.news),
  }
}

export function forecast(d: TickerData, a: Analysis, regime: Regime, cfg: ModelConfig, days: number): Forecast {
  const spot = d.price, t = days / 365, h = a.hist
  const inside = inWindow(d.asOf, d.catalysts.nextEarnings, days), hasSurface = a.surface.smiles.length > 0
  const impliedMove = a.surface.earningsMove, past = h.earningsMove
  const w = hasSurface ? cfg.volatility.impliedWeight : 0
  // Historical side: this stock's own volatility, jumps and earnings reactions.
  const realized = realizedForecast(h, days) * (1 + cfg.volatility.riskOffLift * regime.riskOff)
  const move = inside ? past ?? impliedMove : 0
  const jumps = h.jumpsPerYear * (1 + 0.5 * regime.riskOff)
  const jumpVar = jumps * (h.jumpMean ** 2 + h.jumpSd ** 2)
  // Jumps are already part of measured volatility; carve them out so they are not counted twice.
  const keep = jumpVar > 0.5 * realized ** 2 ? 0.5 * realized ** 2 / jumpVar : 1
  // Market side: total volatility option prices imply, earnings included.
  const implied = hasSurface ? atmVol(a.surface, days) : realized
  const realizedTotal = Math.sqrt(realized ** 2 + move ** 2 / t)
  const vol = w * implied + (1 - w) * realizedTotal, sigma = vol * Math.sqrt(t)
  const u = tiltUnits(a, days, cfg)
  const tilts = { momentum: u.momentum * sigma, value: u.value * sigma, news: u.news * sigma }
  // Use the carry option prices imply, so a dividend inside the window never looks like an edge.
  const carry = hasSurface ? carryTo(a.surface, days) : (regime.rates.short - d.fundamentals.dividendRate / spot) * t
  const input: SimInput = {
    spot, days, drift: carry + tilts.momentum + tilts.value + tilts.news,
    vol: Math.sqrt(realized ** 2 - jumpVar * keep),
    jumpsPerYear: jumps * keep, jumpMean: h.jumpMean, jumpSd: h.jumpSd,
    event: move ? { day: daysBetween(d.asOf, d.catalysts.nextEarnings!), sd: move } : null,
    paths: cfg.paths, seed: cfg.seed,
    market: hasSurface ? { weight: w, quantiles: day => marketQuantiles(a.surface, day) } : undefined,
  }
  const sim = simulate(input)
  const s = sim.terminal, q = (p: number) => quantile(s, p)
  let up = 0
  for (const x of s) if (x > spot) up++
  return {
    days, spot, sigma, carry, tilts, sim, input, vol: { forecast: vol, realized: realizedTotal, implied },
    earnings: { inside, move: past !== null && impliedMove > 0.005 ? (past + impliedMove) / 2 : past ?? impliedMove, implied: impliedMove, historical: past },
    mean: mean(s), median: q(0.5), noNewsMedian: q(0.5) * Math.exp(-tilts.news), probUp: up / s.length,
    range50: [q(0.25), q(0.75)], range80: [q(0.1), q(0.9)], range95: [q(0.025), q(0.975)],
  }
}
