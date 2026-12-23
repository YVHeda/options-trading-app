import { useEffect, useState } from 'react'
import { LEVELS, type Level } from '../engine/strategies.ts'
import { closePick } from '../engine/track.ts'
import type { TickerData } from '../engine/types.ts'
import { Board, Sheet } from '../ui/Board.tsx'
import { day, legText, pct, signedPct, signedUsd, stamp, usd } from '../ui/format.ts'
import { baseConfig, getJson, type Mine as MineState, type MyTrade } from '../ui/state.ts'

interface Mark { profit: number | null; at: string }

/** What each trade would fetch now, from the same quotes and cost rules the site uses everywhere. */
function useMarks(trades: MyTrade[], commission: number) {
  const [marks, set] = useState<Record<string, Mark | 'failed'>>({})
  useEffect(() => {
    let live = true
    for (const symbol of new Set(trades.map(t => t.symbol))) {
      const put = (f: (t: MyTrade) => Mark | 'failed') => live && set(m => ({ ...m, ...Object.fromEntries(trades.filter(t => t.symbol === symbol).map(t => [t.id, f(t)])) }))
      getJson<TickerData>(`t/${symbol}.json`).then(
        d => put(t => ({ profit: closePick(t, d, d.chainAsOf.slice(0, 10), { ...baseConfig.costs, commissionPerContract: commission })?.profit ?? null, at: d.chainAsOf })),
        () => put(() => 'failed'))
    }
    return () => { live = false }
  }, [trades, commission])
  return marks
}

export function Mine({ mine }: { mine: MineState }) {
  const { settings: s, setSettings, trades, setTrades, atRisk } = mine, marks = useMarks(trades, s.commission), today = new Date().toISOString().slice(0, 10)
  const known = trades.map(t => marks[t.id]).filter((m): m is Mark => !!m && m !== 'failed' && m.profit !== null)
  return (
    <>
      <Board><h1>My limits and trades</h1><p className="quiet" style={{ marginTop: 6 }}>Everything on this page is stored in this browser only. Clearing your browser data erases it, and other devices will not see it.</p></Board>
      <Sheet><div className="grid">
      <section className="panel w5">
        <h2>Limits</h2>
        <div className="fields">
          <Money label="Most I will lose on one trade" hint="Trades that risk more are hidden." value={s.maxTrade} onChange={v => setSettings({ ...s, maxTrade: v })} />
          <Money label="Most I will have at risk in total" hint="You are warned before going over." value={s.maxTotal} onChange={v => setSettings({ ...s, maxTotal: v })} />
          <label>
            <span>Commission per contract</span>
            <span className="money">$<input type="number" min={0} step={0.05} value={s.commission} onChange={e => setSettings({ ...s, commission: Math.max(0, +e.target.value || 0) })} /></span>
          </label>
          <fieldset>
            <legend>Trades my broker lets me place</legend>
            {(Object.keys(LEVELS) as Level[]).map(l => (
              <label key={l} className="check"><input type="checkbox" checked={s.levels.includes(l)}
                onChange={e => setSettings({ ...s, levels: (Object.keys(LEVELS) as Level[]).filter(x => (x === l ? e.target.checked : s.levels.includes(x))) })} />{LEVELS[l]}</label>
            ))}
          </fieldset>
        </div>
      </section>
      <section className="panel w7">
        <h2>Money at risk</h2>
        <p className="result num" style={{ margin: '10px 0 4px' }}>{usd(atRisk, 0)}</p>
        <p className="quiet">{s.maxTotal === null ? 'If every open trade below loses the most it can. Set a total limit to be warned before you go over it.'
          : atRisk > s.maxTotal ? `${usd(atRisk - s.maxTotal, 0)} over your ${usd(s.maxTotal, 0)} limit.` : `${pct(atRisk / s.maxTotal)} of your ${usd(s.maxTotal, 0)} limit.`}</p>
        {s.maxTotal !== null && atRisk > s.maxTotal && <p className="banner" style={{ margin: '14px 0 0' }}>Open trades can lose more than your total limit.</p>}
        {known.length > 0 && <p style={{ marginTop: 14 }}>Closing {known.length === trades.length ? 'everything' : `the ${known.length} that could be priced`} at the latest quotes: <strong className={known.reduce((a, m) => a + m.profit!, 0) >= 0 ? 'gain' : 'loss'}>{signedUsd(known.reduce((a, m) => a + m.profit!, 0))}</strong></p>}
      </section>
      <section className="panel w12">
        <h2>Open trades</h2>
        {!trades.length ? <p className="quiet">None yet. On any stock’s Strategy page, select “Track this trade” to paper trade it here.</p> : (
          <div className="scroll"><table className="dense" style={{ marginTop: 10 }}>
            <thead><tr><th>Stock</th><th>Trade</th><th>Opened</th><th>Close by</th><th className="r">Max loss</th><th className="r">If closed now</th><th><span className="sr">Remove</span></th></tr></thead>
            <tbody>{trades.map(t => {
              const m = marks[t.id]
              return (
                <tr key={t.id}>
                  <td><a href={`#/${t.symbol}/strategy`}><strong>{t.symbol}</strong></a></td>
                  <td>{t.kind}<div className="small quiet">{t.legs.map(legText).join('; ')}</div></td>
                  <td>{day(t.opened, true)}</td>
                  <td>{day(t.exit, true)}{t.exit <= today && <div className="small loss">Due</div>}</td>
                  <td className="r">{usd(t.maxLoss, 0)}</td>
                  <td className="r">{!m ? '…' : m === 'failed' ? <>No longer updated<div className="small"><a href={`#/${t.symbol}/forecast`}>Add {t.symbol} back</a></div></> : m.profit === null ? 'No quote' : <><span className={m.profit >= 0 ? 'gain' : 'loss'}>{signedUsd(m.profit)} ({signedPct(m.profit / t.maxLoss, 0)})</span><div className="small quiet">{stamp(m.at)}</div></>}</td>
                  <td className="r"><button className="btn" onClick={() => setTrades(trades.filter(x => x.id !== t.id))} aria-label={`Remove ${t.symbol} ${t.kind}`}>Remove</button></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </section>
      </div></Sheet>
    </>
  )
}

function Money({ label, hint, value, onChange }: { label: string; hint: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <label>
      <span>{label}</span>
      <span className="money">$<input type="number" min={0} step={50} placeholder="No limit" value={value ?? ''} onChange={e => onChange(+e.target.value > 0 ? +e.target.value : null)} /></span>
      <span className="small quiet">{hint}</span>
    </label>
  )
}
