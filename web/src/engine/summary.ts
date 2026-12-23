import type { Regime } from './regime.ts'
import type { Group } from './ranking.ts'
import type { Tag } from './tags.ts'
import type { ClosedPick, ForecastScore, KindSummary } from './track.ts'

export interface PickLine { kind: string; returnOnRisk: number; probProfit: number; maxLoss: number }
export type Status = 'fresh' | 'daily' | 'stale'
/**
 * Whether to warn about old data. A failed refresh counts at once. So does a quote that has missed two
 * trading days, whatever the refresh reported, which catches refreshes that never ran.
 */
export const statusOf = (reported: string | undefined, asOf: string, tradingDays: string[]): Status =>
  (reported === 'fresh' || reported === 'daily') && tradingDays.filter(d => d > asOf.slice(0, 10)).length < 2 ? reported : 'stale'

export interface SummaryRow {
  symbol: string; name: string; sector: string; price: number; asOf: string; status: Status
  /** Puts traded per call today. */
  putCall: number | null
  tag: Tag
  /** Liquid contracts available for a 2-3 week trade. */
  liquid: number; hasOptions: boolean
  change: number | null; momentum: number; overreaction: boolean; marginOfSafety: number | null; news: number
  iv30: number | null; ivRank: number | null
  /** Implied over realized volatility, minus one. Positive = options look expensive. */
  volGap: number
  range80: [number, number]; median: number; nextEarnings: string | null
  picks: Record<Group, PickLine | null>
}
/** A company the screen left out, with what the site last knew about it. */
export interface LeftOut {
  name: string; sector: string; why: string
  last: Pick<SummaryRow, 'asOf' | 'price' | 'range80' | 'iv30' | 'volGap' | 'putCall' | 'marginOfSafety'> | null
}
/** How the company list was chosen: how many each rule removed, in order. */
export interface Screen {
  asOf: string; screened: number; selected: number; dropped: Partial<Record<'size' | 'profit' | 'dividend' | 'sector' | 'options' | 'unknown', number>>
  rules: { minMarketCap: number; minProfitableQuarters: number; quartersWindow: number; minYield: number; maxSectorShare: number }
}
export interface Summary {
  screen: Screen
  generated: string; marketAsOf: string; marketStale: boolean; regime: Regime; rows: SummaryRow[]; sentiment: boolean
  track: { since: string | null; forecasts: ForecastScore[]; kinds: KindSummary[]; recent: ClosedPick[] }
}
