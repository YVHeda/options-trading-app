import { expect, it } from 'vitest'
import { addDays } from '../src/engine/math.ts'
import { closePick, scoreForecasts, type OpenPick } from '../src/engine/track.ts'
import { ASOF, cfg, ticker } from './fixture.ts'

const today = ASOF.slice(0, 10), d = ticker(), e = d.chain[0].expiry, q = d.chain[0].c.find(r => r[0] === 100)!
const pick: OpenPick = { symbol: 'TST', opened: '2026-12-01', exit: today, kind: 'Long call', legs: [{ right: 'call', strike: 100, expiry: e, qty: 1 }], entry: 1, maxLoss: 100.65, expected: 0.1 }

it('closes at the bid side after costs', () => {
  const fill = (q[1] + q[2]) / 2 - 0.75 * (q[2] - q[1]) / 2
  expect(closePick(pick, d, today, cfg.costs)!.profit).toBeCloseTo((fill - 1) * 100 - 1.3, 6)
})
it('settles expired legs at intrinsic value and caps the loss', () => {
  const old = { ...pick, legs: [{ ...pick.legs[0], strike: 500, expiry: addDays(today, -2) }] }
  expect(closePick(old, d, today, cfg.costs)!.profit).toBeCloseTo(-100.65, 6)
})
it('waits for a missing quote, then gives up openly', () => {
  const odd = { ...pick, legs: [{ ...pick.legs[0], strike: 101.37 }] }
  expect(closePick(odd, d, today, cfg.costs)).toBeNull()
  expect(closePick({ ...odd, exit: addDays(today, -9) }, d, today, cfg.costs)!.profit).toBeNull()
})
it('scores only forecasts that have come due', () => {
  const at = (n: number) => d.dates[d.dates.length - 1 - n], f = { median: 1, r50: [0, 9] as [number, number], r80: [8, 9] as [number, number] }
  const line = (date: string) => ({ date, symbol: 'TST', price: 100, iv30: null, putCall: null, forecasts: { 21: f } })
  expect(scoreForecasts([line(at(30)), line(at(5))], [d], [21])).toEqual([{ days: 21, count: 1, in50: 1, in80: 0 }])
})
