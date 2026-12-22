import type { Forecast } from './forecast.ts'
import type { Surface } from './ivSurface.ts'
import { mean, stdev } from './math.ts'
import { simulate } from './monteCarlo.ts'
import { valueAt } from './pricing.ts'
import { financing, marketView, profits, type Evaluated, type Valuer } from './ranking.ts'
import type { ModelConfig } from './types.ts'

export interface ExitResult {
  label: string; ev: number; probProfit: number; tailLoss: number; averageDays: number
  /** Average change against simply holding, and its standard error, in dollars. */
  gain: number; gainError: number
  verdict: 'baseline' | 'better' | 'worse' | 'no clear difference'
}
export interface ExitTest { results: ExitResult[]; checkEvery: number }

/**
 * Replays the trade path by path and closes it at the first check that crosses a target or stop.
 * Rules are compared on identical paths, so luck cancels out of the difference.
 */
export function testExits(e: Pick<Evaluated, 'legs' | 'entry' | 'maxLoss' | 'maxProfit'>, sf: Surface, f: Forecast, cfg: ModelConfig, paths = 4000): ExitTest {
  const steps = simulate({ ...f.input, paths, keepPaths: true }).steps!, n = steps[0].price.length
  const market = marketView(sf, f.days), bias = market.bias(e.legs), scale = sf.spot / f.spot
  const pnl = steps.map(({ day, price }) => {
    const s = price.map(x => x * scale), done = day / f.days
    // Calibration applies fully at the planned exit and not at all today, when quotes are exact.
    const value: Valuer = c => { const k = 1 + (market.factor(c) - 1) * done; return valueAt(c, sf, s, day).map(v => v * k) }
    const adjust = financing(e.entry, sf, day) + bias * done
    return profits(e.legs, value, day, cfg.costs).pnl.map(x => x - adjust)
  })
  const capped = Number.isFinite(e.maxProfit), unit = capped ? e.maxProfit : e.maxLoss
  const share = (x: number) => (capped ? `${x * 100}% of the most it can make` : `${x * 100}% of what you risked`)
  const near = 0.5 * unit, far = (capped ? 0.75 : 1) * unit, stop = -0.5 * e.maxLoss
  const rules: [string, number, number][] = [
    ['Hold to the planned exit', Infinity, -Infinity],
    [`Take profit at ${share(0.5)}`, near, -Infinity],
    [`Take profit at ${share(capped ? 0.75 : 1)}`, far, -Infinity],
    ['Stop out after losing half the risk', Infinity, stop],
    [`Take profit at ${share(0.5)}, or stop at half the risk`, near, stop],
  ]
  let hold: Float64Array | null = null
  const results = rules.map(([label, target, floor], r): ExitResult => {
    const got = new Float64Array(n)
    let days = 0
    for (let p = 0; p < n; p++) {
      let k = 0
      while (k < steps.length - 1 && pnl[k][p] < target && pnl[k][p] > floor) k++
      got[p] = pnl[k][p]
      days += steps[k].day
    }
    hold ??= got
    const diff = got.map((x, p) => x - hold![p]), gain = mean(diff), gainError = stdev(diff) / Math.sqrt(n)
    const clear = Math.abs(gain) > 2 * gainError && Math.abs(gain) > 0.01 * e.maxLoss
    const worst = got.slice().sort().subarray(0, Math.round(n * 0.05))
    return {
      label, ev: mean(got), probProfit: got.reduce((a, x) => a + (x > 0 ? 1 : 0), 0) / n, tailLoss: -mean(worst), averageDays: days / n,
      gain, gainError, verdict: r === 0 ? 'baseline' : !clear ? 'no clear difference' : gain > 0 ? 'better' : 'worse',
    }
  })
  return { results, checkEvery: f.days / steps.length }
}
