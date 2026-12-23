export type Right = 'call' | 'put'
/** [strike, bid, ask, volume, open interest] */
export type Quote = [number, number, number, number, number]
export interface ChainExpiry { expiry: string; c: Quote[]; p: Quote[] }

export interface Fundamentals {
  eps: number | null; forwardEps: number | null; annualEps: [string, number | null][]
  bookValue: number | null; debtToEquity: number | null; currentRatio: number | null
  dividendRate: number; marketCap: number | null; pe: number | null; pb: number | null
  beta: number | null; roe: number | null
  /** Set when statements are in another currency than the price. */
  reportsIn?: string | null
  /** For the financial summary only. Money is in the statement currency, except fund assets. */
  annualRevenue?: [string, number | null][]; annualIncome?: [string, number | null][]
  revenue?: number | null; revenueGrowth?: number | null; netIncome?: number | null; margin?: number | null
  freeCashFlow?: number | null; cash?: number | null; debt?: number | null; payout?: number | null
  dividendYield?: number | null; low52?: number | null; high52?: number | null; expenseRatio?: number | null; assets?: number | null
}
export interface NewsItem { title: string; publisher: string | null; url: string | null; time: string; score: number | null }

export interface TickerData {
  symbol: string; name: string; sector: string; industry: string | null
  /** One sentence from Yahoo's profile. */
  about?: string
  asOf: string; price: number; prevClose: number | null
  dates: string[]; closes: number[]
  fundamentals: Fundamentals
  catalysts: { nextEarnings: string | null; beforeOpen: boolean; earningsEstimated: boolean; pastEarnings: string[]; exDividend: string | null }
  news: NewsItem[]; sentimentSource: string
  chain: ChainExpiry[]; chainAsOf: string; chainSpot: number
  /** Quotes the model ignores, kept only so open trades can still be priced. */
  held?: ChainExpiry[]
  putCall: { volume: number | null; openInterest: number | null }
}
export interface Series { dates: string[]; closes: number[] }
export interface MarketData {
  asOf: string; stale: boolean; series: Record<string, Series>
  putCall: { volume: number | null; openInterest: number | null }
}

export interface Leg { right: Right; strike: number; expiry: string; qty: number }

export interface ModelConfig {
  paths: number; seed: number
  horizons: { id: string; label: string; days: number }[]
  tilts: Record<'momentum' | 'value' | 'news', { enabled: boolean; cap: number; weightByDays: number[][] }>
  newsHalfLifeDays: number
  overreaction: { z: number; lookbackDays: number; shrink: number }
  volatility: { impliedWeight: number; riskOffLift: number }
  graham: { maxGrowth: number; aaaSpreadOverTreasury: number; bearishWeight: number }
  liquidity: { minOpenInterest: number; maxSpreadPct: number; maxSpreadAbs: number }
  costs: { slippage: number; commissionPerContract: number }
  /** What counts as an evergreen company; see tags.ts. */
  evergreen: { maxVolatility: number; minMarketCap: number }
  thinBelow: number
  ranking: { minReturnOnRisk: number; tailWeight: number; lossOddsWeight: number }
}
