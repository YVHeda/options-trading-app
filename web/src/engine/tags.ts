import type { ModelConfig, TickerData } from './types.ts'

export type Tag = 'Evergreen' | 'Cyclical or growth' | 'Fund'

/** Evergreen = large, profitable in every reported year, pays a dividend, and steady over three years. */
export function tagOf(d: TickerData, longVolatility: number, cfg: ModelConfig['evergreen']): Tag {
  if (d.sector === 'Fund') return 'Fund'
  const f = d.fundamentals, years = f.annualEps.map(e => e[1])
  const profitable = years.length >= 3 && years.every(e => e !== null && e > 0) && (f.eps ?? 0) > 0
  return profitable && f.dividendRate > 0 && (f.marketCap ?? 0) >= cfg.minMarketCap && longVolatility <= cfg.maxVolatility
    ? 'Evergreen' : 'Cyclical or growth'
}
