import { useEffect, useState } from 'react'
import type { LeftOut, Summary } from '../engine/summary.ts'
import { day, pct, signedPct, usd } from './format.ts'

const REPO = 'https://github.com/YVHeda/options-trading-app'
const SYMBOL = /^[A-Z]{1,5}(-[A-Z]{1,2})?$/
/** A GitHub request with everything filled in. The add-ticker workflow acts on it only when the repository's owner sends it. */
const request = (symbol: string) => `${REPO}/issues/new?${new URLSearchParams({ title: `Add ticker: ${symbol}`, body: 'Sent from the site. The Add ticker workflow will add it, reply here and close this.' })}`

/** Companies the screen left out, loaded only when someone asks about one. */
export function useLeftOut() {
  const [all, set] = useState<Record<string, LeftOut>>()
  useEffect(() => { import('../../../cache/left_out.json').then(m => set(m.default.companies as unknown as Record<string, LeftOut>), () => set({})) }, [])
  return all
}

export function AddStock({ s, start = '' }: { s: Summary; start?: string }) {
  const [q, setQ] = useState(start), cache = useLeftOut()
  const symbol = q.trim().toUpperCase().replace('.', '-'), row = s.rows.find(r => r.symbol === symbol), known = cache?.[symbol], ok = SYMBOL.test(symbol)
  return (
    <div className="stack prose">
      <label className="add"><span>Ticker</span>
        <input type="search" value={q} maxLength={8} placeholder="e.g. AAPL" autoComplete="off" onChange={e => setQ(e.target.value)} />
        {ok && !row && <a className="btn go" href={request(symbol)} target="_blank" rel="noopener noreferrer">Request {symbol}</a>}
      </label>
      {q.trim() && !ok && <p className="loss">That does not look like a US ticker. Use one to five letters, such as KO or BRK-B.</p>}
      {row && <p><a href={`#/${symbol}/forecast`}>{row.name}</a> is already on your list.</p>}
      {ok && !row && known && <Known symbol={symbol} c={known} />}
      {ok && !row && <p className="quiet small">This opens GitHub with the request filled in. Select “Create” there. The stock appears here about 10 minutes later, and stays on the list even if it fails the screen. Requests are public, under your GitHub name.</p>}
    </div>
  )
}

/** What was already worked out about a company before it left the list. */
export function Known({ symbol, c }: { symbol: string; c: LeftOut }) {
  const a = c.last
  return (
    <div className="stack">
      <p><strong>{c.name}</strong> ({c.sector}) was left out: {c.why}</p>
      {a && <p className="quiet small">Last analyzed {day(a.asOf, true)} at {usd(a.price)}: 80% chance of {usd(a.range80[0])} to {usd(a.range80[1])} in three weeks
        {a.iv30 !== null && `, options implying ${pct(a.iv30)} volatility (${signedPct(a.volGap, 0)} against recent movement)`}
        {a.putCall !== null && `, put/call ${a.putCall.toFixed(2)}`}
        {a.marginOfSafety !== null && `, Graham value ${signedPct(a.marginOfSafety, 0)} against the price`}. {symbol} is not being updated.</p>}
    </div>
  )
}
