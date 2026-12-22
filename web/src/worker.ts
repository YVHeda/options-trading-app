import { analyze, forecast, type Analysis, type Forecast } from './engine/forecast.ts'
import { testExits, type ExitTest } from './engine/exits.ts'
import { rank, type Limits, type Ranking } from './engine/ranking.ts'
import type { Regime } from './engine/regime.ts'
import type { ModelConfig, TickerData } from './engine/types.ts'

export interface Bins { x: number[]; withNews: number[]; withoutNews: number[] }
export interface HorizonResult { id: string; label: string; forecast: Omit<Forecast, 'sim' | 'input'> & { fan: Forecast['sim']['fan'] }; bins: Bins; ranking: Ranking }
export interface Result { analysis: Analysis; horizons: HorizonResult[] }
export interface Request { id: number; data: TickerData; regime: Regime; cfg: ModelConfig; limits: Limits }
export interface ExitRequest { id: number; exits: { horizon: string; index: number } }
export interface Reply { id: number; result?: Result; exits?: ExitTest; error?: string }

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

/** The latest stock, kept so exit rules can be tested for whichever trade is selected. */
let last: { data: TickerData; cfg: ModelConfig; analysis: Analysis; full: Record<string, { f: Forecast; ranking: Ranking }> } | null = null

self.onmessage = (m: MessageEvent<Request | ExitRequest>) => {
  const { id } = m.data
  try {
    if ('exits' in m.data) {
      const { horizon, index } = m.data.exits, h = last?.full[horizon], trade = h?.ranking.qualified[index]
      if (last && h && trade) self.postMessage({ id, exits: testExits(trade, last.analysis.surface, h.f, last.cfg) } satisfies Reply)
      return
    }
    const { data, regime, cfg, limits } = m.data, full: NonNullable<typeof last>['full'] = {}
    const analysis = analyze(data, regime, cfg)
    const horizons = cfg.horizons.map((h): HorizonResult => {
      const f = forecast(data, analysis, regime, cfg, h.days), { sim, input: _input, ...rest } = f
      const ranking = rank(data, analysis.surface, f, cfg, limits)
      full[h.id] = { f, ranking }
      return { id: h.id, label: h.label, forecast: { ...rest, fan: sim.fan }, bins: histogram(sim.terminal, f.tilts.news), ranking }
    })
    last = { data, cfg, analysis, full }
    self.postMessage({ id, result: { analysis, horizons } } satisfies Reply)
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) })
  }
}
