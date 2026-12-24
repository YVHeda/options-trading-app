import { useCallback, useMemo, useState } from 'react'
import { addDays } from '../engine/math.ts'
import { toLegs } from '../engine/pricing.ts'
import type { Goal } from '../engine/ranking.ts'
import { heatmap, presets, scenarioProfit } from '../engine/scenarios.ts'
import { Banner } from '../ui/Banner.tsx'
import { Board, Sheet } from '../ui/Board.tsx'
import { axis, blend, Chart, readable, tip, type Colors } from '../ui/Chart.tsx'
import { day, legText, shortLegs, signedPct, signedUsd, usd } from '../ui/format.ts'
import { useStored, type Loaded } from '../ui/state.ts'
import type { HorizonResult } from '../worker.ts'
import { sorted } from './Strategy.tsx'

const IVS = [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5]

export function Scenarios({ l, h }: { l: Loaded; h: HorizonResult }) {
  const [goal] = useStored<Goal>('goal', 'balanced', ['balanced', 'return', 'probability'])
  const list = useMemo(() => {
    const q = sorted(h, goal).slice(0, 15)
    return q.length ? q : h.ranking.closest ? [h.ranking.closest] : []
  }, [h, goal])
  const [i, setI] = useState(0), sf = l.result.analysis.surface, e = list[i]
  const maxDay = e ? Math.min(...e.legs.map(x => x.contract.days)) : 1
  const [move, setMove] = useState(0), [iv, setIv] = useState(0), [at, setAt] = useState(h.forecast.days), [rate, setRate] = useState(0)
  const d = Math.min(at, maxDay), span = Math.min(0.6, Math.max(0.1, Math.ceil(h.forecast.sigma * 2.5 * 20) / 20))
  const ps = useMemo(() => presets(h.forecast, sf, l.data.fundamentals.beta, maxDay), [h, sf, l, maxDay])
  const map = useMemo(() => {
    const moves = Array.from({ length: 13 }, (_, k) => span * (k - 6) / 6)
    return { moves, z: e ? heatmap(e, sf, moves.map(m => sf.spot * (1 + m)), IVS.map(x => 1 + x), d, rate / 100) : [] }
  }, [e, sf, d, rate, span])
  const build = useCallback((c: Colors) => {
    const m = 1.25 * Math.max(1, ...map.z.flat().map(Math.abs)), narrow = innerWidth < 1000
    return {
      grid: { left: 8, right: 8, top: 8, bottom: 26, containLabel: true },
      tooltip: {
        ...tip(c), trigger: 'item' as const,
        formatter: (p: unknown) => { const [x, y, z] = (p as { value: number[] }).value; return `Stock ${signedPct(map.moves[x])} (${usd(sf.spot * (1 + map.moves[x]))})<br/>IV ${signedPct(IVS[y], 0)}<br/>${signedUsd(z)}` },
      },
      xAxis: { type: 'category' as const, data: map.moves.map(x => signedPct(x, 0)), name: 'Stock move', nameLocation: 'middle' as const, nameGap: 28, ...axis(c), splitLine: { show: false } },
      yAxis: { type: 'category' as const, data: IVS.map(x => `IV ${signedPct(x, 0)}`), ...axis(c), splitLine: { show: false } },
      visualMap: { show: false, min: -m, max: m, inRange: { color: [c.red, c.neutral, c.blue] } },
      series: [{
        type: 'heatmap' as const, data: map.z.flatMap((r, y) => r.map((z, x) => ({ value: [x, y, Math.round(z)], label: { color: readable(blend(c.neutral, z < 0 ? c.red : c.blue, Math.abs(z) / m), 'rgb(0,0,0)', 'rgb(255,255,255)') } }))),
        itemStyle: { borderColor: c.plane, borderWidth: 2, borderRadius: 3 },
        label: { show: !narrow, color: c.ink, fontSize: 11, formatter: (p: { value: unknown }) => String((p.value as number[])[2]).replace('-', '−') },
      }],
    }
  }, [map, sf])
  if (!e) return <Board><p>There is no trade to test: {l.data.symbol} has no liquid options for this holding period. Try a shorter one.</p></Board>

  const price = sf.spot * (1 + move / 100), now = scenarioProfit(e, sf, { price, ivScale: 1 + iv / 100, day: d, rateShift: rate / 100 })
  const slider = (label: string, shown: string, v: number, set: (n: number) => void, min: number, max: number, step: number) => (
    <label>
      <span className="row"><span>{label}</span><strong className="num">{shown}</strong></span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={x => set(+x.target.value)} aria-valuetext={shown} />
    </label>
  )
  return (
    <>
      <Board>
        <div className="head" style={{ marginBottom: 8 }}>
          <div><h2 className="call">{e.kind}</h2><p className="quiet">{toLegs(e.legs).map(legText).join('; ')}</p></div>
          {list.length > 1 && (
            <select aria-label="Trade to test" value={i} onChange={x => setI(+x.target.value)}>
              {list.map((x, j) => <option key={j} value={j}>{x.kind} {shortLegs(toLegs(x.legs))}, {day(x.frontExpiry, true)}</option>)}
            </select>
          )}
        </div>
        {!h.ranking.qualified.length && <Banner>This trade did not clear costs. It is shown only so you can see how it would behave.</Banner>}
        <div className="grid" style={{ marginTop: 16 }}>
          <div className="w8 sliders">
            {slider('Stock price', `${usd(price)} (${signedPct(move / 100)})`, move, setMove, -Math.round(span * 100), Math.round(span * 100), 0.5)}
            {slider('Implied volatility', signedPct(iv / 100, 0), iv, setIv, -50, 100, 5)}
            {slider('Days from now', `${d} (${day(addDays(sf.asOf, d), true)})`, d, setAt, 0, maxDay, 1)}
            {slider('Interest rates', `${rate > 0 ? '+' : ''}${String(rate).replace('-', '−')} points`, rate, setRate, -2, 2, 0.25)}
          </div>
          <div className="w4" aria-live="polite">
            <p className="quiet">Profit or loss</p>
            <p className={`result num ${now >= 0 ? 'gain' : 'loss'}`}>{signedUsd(now)}</p>
            <p className="quiet">{signedPct(now / e.maxLoss, 0)} of the {usd(e.maxLoss, 0)} at risk, before exit costs</p>
          </div>
        </div>
      </Board>
      <Sheet><div className="grid">
      <section className="panel w5">
        <h2>What if</h2>
        <p className="quiet small">Sized to this stock’s own earnings moves and market sensitivity. Select one to load it into the sliders.</p>
        <table style={{ marginTop: 8 }}><tbody>{ps.map(p => {
          const v = scenarioProfit(e, sf, p)
          return (
            <tr key={p.id}>
              <td>
                <button className="btn" onClick={() => { setMove(+((p.price / sf.spot - 1) * 100).toFixed(1)); setIv(Math.round((p.ivScale - 1) * 100)); setAt(p.day); setRate(0) }}>{p.label}</button>
                <div className="small quiet" style={{ marginTop: 4 }}>{p.note}</div>
              </td>
              <td className={`r ${v >= 0 ? 'gain' : 'loss'}`}><strong>{signedUsd(v)}</strong><div className="small">{signedPct(v / e.maxLoss, 0)}</div></td>
            </tr>
          )
        })}</tbody></table>
      </section>
      <section className="panel w7">
        <h2>Price and volatility together, day {d}</h2>
        <p className="quiet small">Profit or loss in dollars. Blue gains, red loses. Follows the day and rate sliders.</p>
        <Chart build={build} height={440} label="Profit by stock move and implied volatility change"
          table={{ head: ['IV', ...map.moves.map(x => signedPct(x, 0))], rows: map.z.map((r, y) => [signedPct(IVS[y], 0), ...r.map(z => signedUsd(z))]) }} />
      </section>
      </div></Sheet>
    </>
  )
}
