import type { Contract, PricedLeg } from './pricing.ts'

export type Outlook = 'bullish' | 'bearish' | 'big move' | 'range-bound'
export interface Candidate { kind: string; outlook: Outlook; legs: PricedLeg[] }

/** Broker approval usually comes in steps like these. */
export const LEVELS = {
  long: 'Buying calls and puts', spread: 'Two-leg spreads', multi: 'Condors and butterflies', calendar: 'Calendars',
} as const
export type Level = keyof typeof LEVELS
export const levelOf = (kind: string): Level =>
  /calendar/.test(kind) ? 'calendar' : /condor|butterfly/.test(kind) ? 'multi' : /spread/.test(kind) ? 'spread' : 'long'

const nearest = (list: Contract[], delta: number) => {
  let best: Contract | undefined, gap = 0.12
  for (const c of list) {
    const d = Math.abs(Math.abs(c.greeks.delta) - delta)
    if (d < gap) { gap = d; best = c }
  }
  return best
}
const leg = (contract: Contract, qty: number): PricedLeg => ({ contract, qty })

/** Every defined-risk structure we consider with all expiries on or after `minDays`. */
export function buildCandidates(contracts: Contract[], minDays: number, spot: number): Candidate[] {
  const out: Candidate[] = [], seen = new Set<string>()
  const add = (kind: string, outlook: Outlook, legs: (PricedLeg | null | undefined)[]) => {
    if (legs.some(l => !l?.contract)) return
    const ls = legs as PricedLeg[]
    const key = kind + ls.map(l => `${l.qty}${l.contract.right}${l.contract.strike}${l.contract.expiry}`).join('|')
    if (new Set(ls.map(l => `${l.contract.right}${l.contract.strike}${l.contract.expiry}`)).size < ls.length || seen.has(key)) return
    seen.add(key)
    out.push({ kind, outlook, legs: ls })
  }
  const byExpiry = new Map<string, Contract[]>()
  for (const c of contracts) {
    if (c.days < minDays) continue
    if (!byExpiry.has(c.expiry)) byExpiry.set(c.expiry, [])
    byExpiry.get(c.expiry)!.push(c)
  }
  const groups = [...byExpiry.values()].sort((a, b) => a[0].days - b[0].days)
    .map(g => ({ days: g[0].days, calls: g.filter(c => c.right === 'call'), puts: g.filter(c => c.right === 'put') }))

  groups.forEach(({ days, calls, puts }, gi) => {
    const long = days >= 270 ? 'LEAPS' : 'Long'
    const C = (d: number) => nearest(calls, d), P = (d: number) => nearest(puts, d)
    const two = (a?: Contract, b?: Contract): (PricedLeg | null)[] => [a ? leg(a, 1) : null, b ? leg(b, -1) : null]
    for (const d of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
      const c = C(d), p = P(d)
      add(`${long} call`, 'bullish', [c && leg(c, 1)])
      add(`${long} put`, 'bearish', [p && leg(p, 1)])
    }
    for (const buy of [0.7, 0.6, 0.5, 0.4]) for (const sell of [0.4, 0.3, 0.2]) {
      if (buy - sell < 0.15) continue
      const c1 = C(buy), c2 = C(sell), p1 = P(buy), p2 = P(sell)
      if (c1 && c2 && c1.strike < c2.strike) add('Bull call spread', 'bullish', two(c1, c2))
      if (p1 && p2 && p1.strike > p2.strike) add('Bear put spread', 'bearish', two(p1, p2))
    }
    for (const sell of [0.4, 0.3, 0.2]) for (const buy of [0.25, 0.15, 0.08]) {
      if (sell - buy < 0.08) continue
      const c1 = C(sell), c2 = C(buy), p1 = P(sell), p2 = P(buy)
      if (p1 && p2 && p2.strike < p1.strike) add('Bull put spread', 'bullish', two(p2, p1))
      if (c1 && c2 && c2.strike > c1.strike) add('Bear call spread', 'bearish', two(c2, c1))
      if (p1 && p2 && c1 && c2 && p2.strike < p1.strike && p1.strike < c1.strike && c1.strike < c2.strike)
        add('Iron condor', 'range-bound', [...two(p2, p1), ...two(c2, c1)])
    }
    const atm = calls.reduce<Contract | undefined>((a, c) => (!a || Math.abs(c.strike - spot) < Math.abs(a.strike - spot) ? c : a), undefined)
    const same = atm && puts.find(p => p.strike === atm.strike)
    if (atm && same) add('Long straddle', 'big move', [leg(atm, 1), leg(same, 1)])
    for (const d of [0.35, 0.25]) {
      const c = C(d), p = P(d)
      if (c && p && c.strike > p.strike) add('Long strangle', 'big move', [leg(c, 1), leg(p, 1)])
    }
    for (const center of [0.6, 0.5, 0.4]) for (const wing of [0.2, 0.3]) {
      const m = C(center), lo = C(Math.min(0.85, center + wing))
      const hi = m && lo && calls.find(c => Math.abs(c.strike - (2 * m.strike - lo.strike)) < 1e-6)
      if (m && lo && hi && lo.strike < m.strike) add('Call butterfly', center === 0.4 ? 'bullish' : 'range-bound', [leg(lo, 1), leg(m, -2), leg(hi, 1)])
    }
    // Calendars: sell this expiry, buy a later one at the same strike.
    for (const far of groups.slice(gi + 1, gi + 4)) for (const d of [0.5, 0.35]) {
      const c = C(d), cf = c && far.calls.find(x => x.strike === c.strike)
      if (c && cf) add('Call calendar', d < 0.5 ? 'bullish' : 'range-bound', [leg(cf, 1), leg(c, -1)])
      const p = P(d), pf = p && far.puts.find(x => x.strike === p.strike)
      if (p && pf && d < 0.5) add('Put calendar', 'bearish', [leg(pf, 1), leg(p, -1)])
    }
  })
  return out
}

/**
 * Lowest and highest value of the structure at its first expiry, per share.
 * Exact for one expiry (payoffs are straight lines between strikes). A calendar's later
 * leg is always worth at least the earlier one, so its floor is zero.
 */
export function payoffBounds(legs: PricedLeg[]): { min: number; max: number } {
  if (new Set(legs.map(l => l.contract.expiry)).size > 1) return { min: 0, max: Infinity }
  const at = (s: number) => legs.reduce((a, { contract: c, qty }) => a + qty * Math.max(c.right === 'call' ? s - c.strike : c.strike - s, 0), 0)
  const v = [0, ...legs.map(l => l.contract.strike)].map(at)
  const upside = legs.reduce((a, l) => a + (l.contract.right === 'call' ? l.qty : 0), 0)
  return { min: upside < 0 ? -Infinity : Math.min(...v), max: upside > 0 ? Infinity : Math.max(...v) }
}
