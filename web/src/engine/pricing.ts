import { greeks, impliedVol, price, type Greeks } from './blackScholes.ts'
import { forwardYield, volAt, type Surface } from './ivSurface.ts'
import { daysBetween } from './math.ts'
import type { ChainExpiry, Leg, ModelConfig, Quote, Right } from './types.ts'

export interface Contract {
  right: Right; strike: number; expiry: string; days: number
  bid: number; ask: number; mid: number; half: number
  volume: number; openInterest: number
  iv: number
  /** This contract's own IV less the fitted smile. Carried forward so fit error is never an "edge". */
  residual: number
  greeks: Greeks
}
export interface PricedLeg { contract: Contract; qty: number }

/** Contracts with a live two-sided market and enough interest to trade. */
export function liquidContracts(chain: ChainExpiry[], sf: Surface, liq: ModelConfig['liquidity']): Contract[] {
  const out: Contract[] = []
  for (const e of chain) {
    if (!sf.smiles.some(m => m.expiry === e.expiry)) continue
    for (const [rows, right] of [[e.c, 'call'], [e.p, 'put']] as [Quote[], Right][]) {
      for (const q of rows) {
        const [, bid, ask, , oi] = q, spread = ask - bid
        if (bid <= 0 || oi < liq.minOpenInterest) continue
        if (spread > liq.maxSpreadAbs && spread / ((ask + bid) / 2) > liq.maxSpreadPct) continue
        const c = toContract(q, right, e.expiry, sf)
        if (c) out.push(c)
      }
    }
  }
  return out
}

export function toContract([strike, bid, ask, volume, openInterest]: Quote, right: Right, expiry: string, sf: Surface): Contract | null {
  const days = daysBetween(sf.asOf, expiry), t = days / 365, mid = (bid + ask) / 2
  const q = forwardYield(sf, 0, days), iv = impliedVol(right, mid, sf.spot, strike, t, sf.r, q)
  if (iv === null) return null
  return {
    right, strike, expiry, days, bid, ask, mid, half: (ask - bid) / 2, volume, openInterest, iv,
    residual: iv - volAt(sf, sf.spot, strike, 0, days, q), greeks: greeks(right, sf.spot, strike, t, sf.r, q, iv),
  }
}

export interface Shock { ivScale: number; rateShift: number }
const NO_SHOCK: Shock = { ivScale: 1, rateShift: 0 }

/** Black-Scholes value of one contract with the stock at each price in `s`, `day` days from now. */
export function valueAt(c: Contract, sf: Surface, s: ArrayLike<number>, day: number, shock = NO_SHOCK): Float64Array {
  const out = new Float64Array(s.length), left = c.days - day
  if (left <= 0) {
    for (let i = 0; i < s.length; i++) out[i] = Math.max(c.right === 'call' ? s[i] - c.strike : c.strike - s[i], 0)
    return out
  }
  const q = forwardYield(sf, Math.max(0, day), c.days), t = left / 365, r = sf.r + shock.rateShift
  for (let i = 0; i < s.length; i++) {
    const v = Math.max(0.03, volAt(sf, s[i], c.strike, day, c.days, q) + c.residual) * shock.ivScale
    // American options never trade below what exercising them now would pay.
    const now = c.right === 'call' ? s[i] - c.strike : c.strike - s[i]
    out[i] = Math.max(price(c.right, s[i], c.strike, t, r, q, v), now, 0)
  }
  return out
}

export const toLegs = (legs: PricedLeg[]): Leg[] =>
  legs.map(l => ({ right: l.contract.right, strike: l.contract.strike, expiry: l.contract.expiry, qty: l.qty }))
