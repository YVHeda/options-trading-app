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
  /** On the list that is refreshed four times a day. */
  often: boolean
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
export interface Summary {
  generated: string; marketAsOf: string; marketStale: boolean; regime: Regime; rows: SummaryRow[]; sentiment: boolean
  track: { since: string | null; forecasts: ForecastScore[]; kinds: KindSummary[]; recent: ClosedPick[] }
}
