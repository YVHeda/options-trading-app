import type { Leg } from '../engine/types.ts'

export const usd = (x: number, d = 2) =>
  !Number.isFinite(x) ? 'Unlimited' : `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
export const signedUsd = (x: number, d = 0) => (x > 0 ? '+' : '') + usd(x, d)
export const pct = (x: number, d = 0) => `${(x * 100).toFixed(d).replace('-', '−')}%`
export const signedPct = (x: number, d = 1) => {
  const r = Math.round(x * 100 * 10 ** d) / 10 ** d
  return r === 0 ? pct(0, d) : (r > 0 ? '+' : '') + pct(x, d)
}
/** $815.8B, or EUR 28.4B for another currency. */
export const big = (x: number, currency?: string | null) => {
  const [size, unit] = Math.abs(x) >= 1e12 ? [1e12, 'T'] : Math.abs(x) >= 1e9 ? [1e9, 'B'] : [1e6, 'M']
  return `${x < 0 ? '−' : ''}${currency ? `${currency} ` : '$'}${(Math.abs(x) / size).toFixed(unit === 'M' ? 0 : 1)}${unit}`
}
export const day = (iso: string, year = false) =>
  new Date(iso.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...(year ? { year: 'numeric' } : {}) })
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET'
export const hoursSince = (iso: string) => (Date.now() - Date.parse(iso)) / 3600000
export const strike = (k: number) => (Number.isInteger(k) ? String(k) : k.toFixed(2).replace(/0$/, ''))
export const legText = (l: Leg) => `${l.qty > 0 ? 'Buy' : 'Sell'} ${Math.abs(l.qty)} × ${day(l.expiry, true)} $${strike(l.strike)} ${l.right}`
/** "350/360 call" style shorthand for tables. */
export const shortLegs = (legs: Leg[]) =>
  legs.map(l => `${l.qty > 0 ? '+' : '−'}${Math.abs(l.qty) > 1 ? Math.abs(l.qty) : ''}${strike(l.strike)}${l.right === 'call' ? 'C' : 'P'}`).join(' ')
