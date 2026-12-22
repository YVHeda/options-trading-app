import type { Regime } from './regime.ts'
import type { Group } from './ranking.ts'
import type { Tag } from './tags.ts'
import type { ClosedPick, ForecastScore, PickSummary } from './track.ts'

export interface PickLine { kind: string; returnOnRisk: number; probProfit: number; maxLoss: number }
export interface SummaryRow {
  symbol: string; name: string; sector: string; price: number; asOf: string; status: 'fresh' | 'stale' | 'daily' | 'missing'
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
  track: { since: string | null; forecasts: ForecastScore[]; picks: PickSummary; recent: ClosedPick[] }
}
