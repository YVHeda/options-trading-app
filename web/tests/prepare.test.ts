import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import universe from '../../config/universe.json'
import { addDays } from '../src/engine/math.ts'
import type { Summary } from '../src/engine/summary.ts'
import { newPicks, type ClosedPick, type LogLine, type OpenPick } from '../src/engine/track.ts'
import type { Evaluated } from '../src/engine/ranking.ts'
import type { TickerData } from '../src/engine/types.ts'
import { ASOF, chain, market, ticker } from './fixture.ts'

/** Runs the real script the way the daily refresh does. */
const today = ASOF.slice(0, 10), [core, second] = universe.screened, off = 'ZZZZ'
let dir = '', data = '', hist = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'prepare-')); data = join(dir, 'data'); hist = join(dir, 'history'); mkdirSync(join(data, 't'), { recursive: true }); mkdirSync(hist) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = <T>(f: string) => JSON.parse(readFileSync(join(hist, f), 'utf8')) as T
function run(stocks: TickerData[], flags = ['--log'], status: Record<string, string> = {}) {
  writeFileSync(join(data, 'market.json'), JSON.stringify(market()))
  writeFileSync(join(data, 'status.json'), JSON.stringify({ generated: ASOF, tickers: { ...Object.fromEntries(stocks.map(s => [s.symbol, 'fresh'])), ...status } }))
  for (const s of stocks) writeFileSync(join(data, 't', `${s.symbol}.json`), JSON.stringify(s))
  execFileSync(process.execPath, ['scripts/prepare.ts', '--data', data, '--history', hist, ...flags])
  const lines = readFileSync(join(hist, 'log.jsonl'), 'utf8').trim()
  return {
    summary: JSON.parse(readFileSync(join(data, 'summary.json'), 'utf8')) as Summary,
    open: read<OpenPick[]>('open.json'), closed: read<ClosedPick[]>('closed.json'), log: lines ? lines.split('\n').map(l => JSON.parse(l) as LogLine) : [],
  }
}
const cheap = (symbol: string, over: Partial<TickerData> = {}) => ticker({ symbol, chain: chain(100, () => 0.12), ...over })
const pick = (over: Partial<OpenPick> = {}): OpenPick => {
  const e = chain(100, () => 0.12)[0]
  return { symbol: core, opened: addDays(today, -21), exit: today, kind: 'Long call', legs: [{ right: 'call', strike: 100, expiry: e.expiry, qty: 1 }], entry: 1, maxLoss: 100.65, expected: 0.1, ...over }
}

it('logs a forecast and trades for every listed stock, once a day', () => {
  const one = run([cheap(core), cheap(second)])
  expect(one.log.map(l => l.symbol).sort()).toEqual([core, second].sort())
  expect(one.log[0].forecasts['21'].r80[0]).toBeLessThan(1)
  expect(one.open.map(p => [p.symbol, p.group]).sort()).toEqual([[core, 'volatility'], [second, 'volatility']].sort())
  expect(one.open[0]).toMatchObject({ opened: today, exit: addDays(today, 21) })
  const two = run([cheap(core), cheap(second)])
  expect([two.log.length, two.open.length]).toEqual([2, 2])
})

it('logs nothing without --log, or from quotes that are not from today', () => {
  expect(run([cheap(core)], [])).toMatchObject({ log: [], open: [] })
  const old = cheap(core, { chainAsOf: addDays(today, -1) + 'T19:00:00Z' })
  expect(run([old])).toMatchObject({ log: [], open: [] })
})

it('closes due trades from held quotes and reports each kind apart', () => {
  // Unlabeled trades were logged before kinds existed. They must not block or blend into the new record.
  const full = cheap(core), stock = { ...full, chain: full.chain.slice(1), held: full.chain.slice(0, 1) }
  writeFileSync(join(hist, 'open.json'), JSON.stringify([pick({ group: 'directional' }), pick({ group: 'volatility', exit: addDays(today, 5) }), pick()]))
  const { summary, open, closed } = run([stock], [])
  expect(closed.map(c => c.group)).toEqual(['directional', undefined])
  expect(closed.every(c => c.profit !== null)).toBe(true)
  expect(open.map(p => p.group)).toEqual(['volatility'])
  expect(summary.track.kinds.map(k => [k.group, k.open, k.closed])).toEqual([['directional', 0, 1], ['volatility', 1, 0], [null, 0, 1]])
})

it('closes trades in stocks that left the list without showing or trading them again', () => {
  writeFileSync(join(hist, 'open.json'), JSON.stringify([pick({ symbol: off, group: 'volatility' })]))
  const { summary, open, closed, log } = run([cheap(core), cheap(off)])
  expect(closed.map(c => [c.symbol, c.profit !== null])).toEqual([[off, true]])
  expect([summary.rows.map(r => r.symbol), open.map(p => p.symbol), log.map(l => l.symbol)]).toEqual([[core], [core], [core]])
})

it('marks a stock whose refresh failed', () => {
  expect(run([cheap(core)], [], { [core]: 'stale' }).summary.rows[0].status).toBe('stale')
  expect(existsSync(join(hist, 'open.json'))).toBe(true)
})

it('opens the best trade of each kind, skipping only a kind that is already open', () => {
  const e = (group: string, kind: string) => ({ group, kind, legs: [], entry: 1, maxLoss: 100, returnOnRisk: 0.05 }) as unknown as Evaluated
  const list = [e('volatility', 'Long straddle'), e('volatility', 'Long strangle'), e('directional', 'Long call')]
  const kinds = (open: OpenPick[]) => newPicks(core, list, open, today, 21).map(p => p.kind)
  expect(kinds([])).toEqual(['Long call', 'Long straddle'])
  expect(kinds([pick({ group: 'volatility' })])).toEqual(['Long call'])
  expect(kinds([pick()])).toEqual(['Long call', 'Long straddle'])
  expect(kinds([pick({ group: 'volatility', symbol: 'OTHER' })])).toHaveLength(2)
})
