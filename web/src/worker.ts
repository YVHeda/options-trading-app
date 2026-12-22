import { analyze, forecast, type Analysis, type Forecast } from './engine/forecast.ts'
import { rank, type Ranking } from './engine/ranking.ts'
import type { Regime } from './engine/regime.ts'
import type { ModelConfig, TickerData } from './engine/types.ts'

export interface Bins { x: number[]; withNews: number[]; withoutNews: number[] }
export interface HorizonResult { id: string; label: string; forecast: Omit<Forecast, 'sim'> & { fan: Forecast['sim']['fan'] }; bins: Bins; ranking: Ranking }
export interface Result { analysis: Analysis; horizons: HorizonResult[] }
export interface Request { id: number; data: TickerData; regime: Regime; cfg: ModelConfig }

/** Share of simulated prices in each bin, with the news tilt and with it removed. */
function histogram(sorted: Float64Array, newsTilt: number, n = 44): Bins {
  const lo = sorted[Math.floor(sorted.length * 0.003)], hi = sorted[Math.floor(sorted.length * 0.997)], w = (hi - lo) / n
  const count = (k: number) => {
    const c = new Array<number>(n).fill(0)
    for (const s of sorted) { const i = Math.floor((s * k - lo) / w); if (i >= 0 && i < n) c[i] += 1 / sorted.length }
    return c
  }
  return { x: Array.from({ length: n }, (_, i) => lo + (i + 0.5) * w), withNews: count(1), withoutNews: count(Math.exp(-newsTilt)) }
}

self.onmessage = (m: MessageEvent<Request>) => {
  const { id, data, regime, cfg } = m.data
  try {
    const analysis = analyze(data, regime, cfg)
    const horizons = cfg.horizons.map((h): HorizonResult => {
      const f = forecast(data, analysis, regime, cfg, h.days), { sim, ...rest } = f
      return { id: h.id, label: h.label, forecast: { ...rest, fan: sim.fan }, bins: histogram(sim.terminal, f.tilts.news), ranking: rank(data, analysis.surface, f, cfg) }
    })
    self.postMessage({ id, result: { analysis, horizons } satisfies Result })
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) })
  }
}
