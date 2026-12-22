import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SummaryRow } from '../engine/summary.ts'
import { signedPct } from './format.ts'

/** The full-width quotation board at the top of each page. Everything on it uses the chalk palette. */
export const Board = ({ children }: { children: ReactNode }) => <div className="board"><div className="in">{children}</div></div>
export const Sheet = ({ children }: { children: ReactNode }) => <div className="in sheet">{children}</div>

const ROW = 21

/** Tickers stacked either side of a centre line, by how dear their options are against how much the stock has been moving. */
export function QuoteBoard({ rows }: { rows: SummaryRow[] }) {
  const ref = useRef<HTMLDivElement>(null), [W, setW] = useState(1000)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])
  const best = (r: SummaryRow) => Math.max(r.picks.directional?.returnOnRisk ?? -1, r.picks.volatility?.returnOnRisk ?? -1)
  // Tradable stocks first, then the often-refreshed ones, up to what stays readable.
  const room = W < 640 ? 45 : 110
  const shown = rows.filter(r => r.hasOptions && (best(r) > 0 || r.status !== 'daily')).sort((a, b) => best(b) - best(a)).slice(0, room)
  if (!shown.length) return null
  // Nine in ten stocks set the scale; the few beyond it stack in the end columns.
  const gaps = shown.map(r => Math.abs(r.volGap)).sort((a, b) => a - b), reach = Math.max(0.1, gaps[Math.floor(gaps.length * 0.9)])
  const half = Math.max(3, Math.floor(W / 2 / (W < 640 ? 43 : 56))), cell = W / 2 / half
  const columns: SummaryRow[][] = Array.from({ length: half * 2 }, () => [])
  for (const r of shown) {
    const x = Math.max(-1, Math.min(0.9999, r.volGap / reach))
    columns[Math.floor((x + 1) * half)].push(r)
  }
  const tall = Math.max(...columns.map(c => c.length)), H = tall * ROW + 10
  return (
    <figure className="quotes">
      <div ref={ref} className="quotes-plot" style={{ height: H }}>
        <span className="spine" aria-hidden="true" />
        {columns.map((c, i) => c.map((r, j) => {
          const trade = best(r) > 0
          return (
            <a key={r.symbol} className={trade ? 'q on' : 'q'} href={`#/${r.symbol}/${trade ? 'strategy' : 'forecast'}`} style={{ left: i * cell, width: cell, bottom: j * ROW + 4 }}
              title={`${r.name}: options imply ${signedPct(r.volGap, 0)} against recent movement${trade ? `. Best trade ${signedPct(best(r))} expected` : ''}`}>{r.symbol}</a>
          )
        }))}
      </div>
      <div className="quotes-axis"><span>Cheap options ({signedPct(-reach, 0)} or more)</span><span>In line</span><span>Expensive ({signedPct(reach, 0)} or more)</span></div>
      <figcaption>Option prices against how much each stock has been moving. <strong>Yellow</strong> has a 2-3 week trade that clears costs. Select a ticker to open it.</figcaption>
    </figure>
  )
}
