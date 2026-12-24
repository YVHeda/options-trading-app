import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import vol from '../../../config/volatility_test.json'
import type { ExitTest } from '../engine/exits.ts'
import { toLegs } from '../engine/pricing.ts'
import { profitCurve, type Evaluated, type Goal, type Group } from '../engine/ranking.ts'
import { Banner } from '../ui/Banner.tsx'
import { Board, Sheet } from '../ui/Board.tsx'
import { axis, Chart, tip, type Colors } from '../ui/Chart.tsx'
import { day, legText, pct, shortLegs, signedPct, signedUsd, usd } from '../ui/format.ts'
import { Swap } from '../ui/Icon.tsx'
import { Ruler } from '../ui/Ruler.tsx'
import { useStored, type Loaded, type Mine } from '../ui/state.ts'
import type { HorizonResult } from '../worker.ts'

interface Props { l: Loaded; h: HorizonResult }
type Ask = (horizon: string, index: number, done: (t: ExitTest) => void) => () => void
const GROUPS: Record<Group, [string, string]> = {
  directional: ['Directional', 'These need the stock to go the way the forecast leans.'],
  volatility: ['Volatility', 'These are not a view on the company. They profit only if options are mispriced compared with the model’s volatility estimate.'],
}
const GOALS: Record<Goal, string> = { balanced: 'Balanced', return: 'Highest expected return', probability: 'Best chance of profit' }
const ROBUST: Record<Evaluated['robustness'], [string, string]> = {
  'no view needed': ['Works without a price view', 'Expected profit stays positive even with the forecast’s directional inputs removed. The edge comes from volatility pricing.'],
  'survives half': ['Works if the forecast is half right', 'Expected profit stays positive with the directional inputs cut in half, but not without them.'],
  'needs forecast': ['Needs the forecast to be right', 'Cutting the directional inputs in half turns the expected profit negative.'],
}
export const sorted = (h: HorizonResult, goal: Goal, group?: Group) => h.ranking.qualified.filter(e => !group || e.group === group).sort((a, b) => b.scores[goal] - a.scores[goal])

function useCurves(e: Evaluated, { l, h }: Props) {
  return useMemo(() => {
    const sf = l.result.analysis.surface, f = h.forecast, [a, b] = f.range95
    const near = [...e.legs.map(x => x.contract.strike), ...e.breakevens.filter(x => x > a * 0.8 && x < b * 1.2)]
    const lo = Math.min(a, ...near) * 0.97, hi = Math.max(b, ...near) * 1.03
    const prices = Array.from({ length: 161 }, (_, i) => lo + (hi - lo) * i / 160), front = Math.min(...e.legs.map(x => x.contract.days))
    return { prices, exit: [...profitCurve(e, sf, prices, f.days)], expiry: [...profitCurve(e, sf, prices, front)] }
  }, [e, l, h])
}

export function Strategy({ l, h, onHorizon, mine, askExits }: Props & { onHorizon: (id: string) => void; mine: Mine; askExits: Ask }) {
  const [goal, setGoal] = useStored<Goal>('goal', 'balanced', ['balanced', 'return', 'probability']), [i, setI] = useState(0)
  const [picked, setPicked] = useState<Group>(), count = (g: Group) => h.ranking.qualified.filter(e => e.group === g).length
  const group = picked && count(picked) ? picked : count('directional') ? 'directional' : 'volatility'
  const list = useMemo(() => sorted(h, goal, group), [h, goal, group])
  useEffect(() => setI(0), [list])
  const e = list[Math.min(i, list.length - 1)] as Evaluated | undefined
  const rank = (
    <div className="rank">
      <label className="quiet" htmlFor="goal">Rank by</label>
      <select id="goal" value={goal} onChange={x => setGoal(x.target.value as Goal)}>{Object.entries(GOALS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    </div>
  )
  return (
    <>
      <Board>
        {h.ranking.qualified.length > 0 && <div className="controls"><div className="seg" role="group" aria-label="Kind of trade">
          {(Object.keys(GROUPS) as Group[]).map(g => <button key={g} disabled={!count(g)} aria-pressed={group === g} onClick={() => setPicked(g)}>{GROUPS[g][0]} ({count(g)})</button>)}
        </div></div>}
      {e ? <Called rank={rank} e={e} l={l} h={h} top={i === 0} note={GROUPS[group][1] + (count('directional') ? '' : ' No trade that relies on direction clears costs here.')} /> : <NoTrade rank={rank} l={l} h={h} />}
      </Board>
      <Sheet><div className="grid">
        {e && <Ticket e={e} l={l} mine={mine} />}
        {e && <Payoff e={e} l={l} h={h} />}
        {e && <GreeksPanel e={e} />}
        {e && <Exits key={h.id + h.ranking.qualified.indexOf(e)} h={h} index={h.ranking.qualified.indexOf(e)} ask={askExits} />}
        {list.length > 1 && (
          <section className="panel w12">
            <h2>All {GROUPS[group][0].toLowerCase()} trades that clear costs</h2>
            <p className="quiet small">{h.ranking.considered} combinations tested, {list.length} qualified{list.length > 15 && ', top 15 shown'}. Select one to see its ticket.</p>
            <div className="scroll"><table className="dense" style={{ marginTop: 12 }}>
              <thead><tr><th>Strategy</th><th>Legs</th><th>Expiry</th><th className="r">Cost</th><th className="r">Max loss</th><th className="r">Expected return on risk</th><th className="r">Chance of profit</th><th>Depends on forecast</th></tr></thead>
              <tbody>{list.slice(0, 15).map((x, j) => (
                <tr key={j} className={x === e ? 'on' : ''}>
                  <td><button className="btn" aria-pressed={x === e} onClick={() => { setI(j); scrollTo({ top: 0 }) }}>{x.kind}</button></td>
                  <td>{shortLegs(toLegs(x.legs))}</td>
                  <td>{[...new Set(x.legs.map(y => y.contract.expiry))].sort().map(y => day(y, true)).join(' / ')}</td>
                  <td className="r">{x.entry >= 0 ? usd(x.entry * 100, 0) : `${usd(-x.entry * 100, 0)} credit`}</td>
                  <td className="r">{usd(x.maxLoss, 0)}</td><td className="r">{signedPct(x.returnOnRisk)}</td><td className="r">{pct(x.probProfit)}</td><td>{ROBUST[x.robustness][0]}</td>
                </tr>))}</tbody>
            </table></div>
          </section>
        )}
        <Compare l={l} goal={goal} now={h.id} onHorizon={onHorizon} />
      </div></Sheet>
    </>
  )
}

/** The chosen trade, chalked up: what it is and where it makes money. */
function Called({ e, l, h, top, note, rank }: Props & { rank: ReactNode; e: Evaluated; top: boolean; note: string }) {
  const c = useCurves(e, { l, h })
  return (
    <section>
      {e.group === 'volatility' && <Banner><strong>This kind of trade lost in our history test.</strong> When options looked this cheap in the past, they still turned out too expensive {pct(1 - vol.cheap.all.won)} of the time. Treat the expected profit below as unproven. <a href="#/method">See the test</a>.</Banner>}
      <div className="head call-row"><h2 className="call">{e.kind}</h2>{rank}</div>
      <p>{top ? 'Top-ranked trade' : 'Selected trade'} for a {e.outlook} outlook. Close it by {day(e.exitDate, true)}.</p>
      <p className="quiet prose">{note}</p>
      <Ruler spot={l.result.analysis.surface.spot} range={h.forecast.range80} breakevens={e.breakevens} prices={c.prices} profit={c.exit}
        strikes={e.legs.map(x => ({ strike: x.contract.strike, qty: x.qty, right: x.contract.right }))} />
      <div className="legend">
        <span><i style={{ background: 'var(--orange)' }} />Profitable at the planned exit</span><span><i style={{ background: 'var(--blue)' }} />80% forecast range</span>
      </div>
    </section>
  )
}

function Ticket({ e, l, mine }: { l: Loaded; e: Evaluated; mine: Mine }) {
  const [tag, why] = ROBUST[e.robustness], multi = e.legs.some(x => x.contract.expiry !== e.frontExpiry)
  return (
    <section className="ticket">
      <div className="head" style={{ marginBottom: 0 }}><h2>Order for one unit</h2><span className="tag">{tag}</span></div>
      <ul className="legs">{toLegs(e.legs).map((x, j) => {
        const k = e.legs[j].contract, fill = k.mid + Math.sign(x.qty) * l.cfg.costs.slippage * k.half
        return (
          <li key={j} className="num">
            <span className="side">{x.qty > 0 ? 'Buy' : 'Sell'}</span><span>{legText(x).replace(/^(Buy|Sell) /, '')}</span>
            <span className="fill">near {usd(fill)} (bid {usd(k.bid)}, ask {usd(k.ask)})</span>
          </li>
        )
      })}</ul>
      <dl className="stat">
        <div><dt>{e.entry >= 0 ? 'You pay' : 'You receive'}</dt><dd>{usd(Math.abs(e.entry) * 100, 0)}</dd></div>
        <div><dt>Most you can lose</dt><dd>{usd(e.maxLoss, 0)}</dd></div>
        <div><dt>Most you can make</dt><dd>{multi ? 'Varies' : usd(e.maxProfit, 0)}</dd></div>
        <div><dt>Breakeven at expiry</dt><dd>{e.breakevens.length ? e.breakevens.map(b => usd(b)).join(', ') : 'None'}</dd></div>
        <div><dt>Chance of profit</dt><dd>{pct(e.probProfit)}</dd></div>
        <div><dt>Expected profit</dt><dd>{signedUsd(e.ev)}</dd></div>
        <div><dt>Expected return on risk</dt><dd>{signedPct(e.returnOnRisk)}</dd></div>
        <div><dt>Average of worst 5%</dt><dd>{usd(-e.tailLoss, 0)}</dd></div>
      </dl>
      <p className="small quiet prose" style={{ marginTop: 16 }}>
        Per one unit of the trade (100 shares per contract), after spreads, commissions and interest. {why}
        {e.probProfit < 0.4 && ' This trade loses more often than it wins and relies on occasional larger gains.'}
      </p>
      <Track e={e} symbol={l.data.symbol} opened={l.data.chainAsOf.slice(0, 10)} mine={mine} />
      {e.warnings.length > 0 && <ul className="warns">{e.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
    </section>
  )
}

function Track({ e, symbol, opened, mine }: { e: Evaluated; symbol: string; opened: string; mine: Mine }) {
  const legs = toLegs(e.legs), same = (x: unknown) => JSON.stringify(x) === JSON.stringify(legs), on = mine.trades.some(t => t.symbol === symbol && same(t.legs))
  const total = mine.atRisk + e.maxLoss, max = mine.settings.maxTotal
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      {!on && max !== null && total > max && <Banner>Adding this would put {usd(total, 0)} at risk, over your {usd(max, 0)} total limit.</Banner>}
      <p className="num"><button className="btn" disabled={on} onClick={() => mine.setTrades([...mine.trades, { id: `${Date.now()}`, symbol, opened, exit: e.exitDate, kind: e.kind, legs, entry: e.entry, maxLoss: e.maxLoss, expected: e.returnOnRisk, group: e.group }])}><Swap on={on} a="plus" b="check" />{on ? 'Tracking' : 'Track this trade'}</button> <span className="quiet small">{on ? <>See it in <a href="#/mine">My limits and trades</a>.</> : 'Saves it in this browser as a paper trade. No order is placed.'}</span></p>
    </div>
  )
}

function Exits({ h, index, ask }: { h: HorizonResult; index: number; ask: Ask }) {
  const [t, set] = useState<ExitTest>()
  useEffect(() => ask(h.id, index, set), [ask, h, index])
  const best = t?.results.filter(r => r.verdict === 'better').sort((a, b) => b.gain - a.gain)[0]
  return (
    <section className="panel w12">
      <h2>When to close</h2>
      {!t ? <p className="quiet" role="status">Testing exit rules…</p> : (
        <>
          <p className="quiet small">{best ? `“${best.label}” raised the average result in the simulation.` : 'No rule clearly beat holding to the planned exit. Targets and stops change how results are spread out more than how much you make on average.'} {t.checkEvery < 1.5 ? 'Checked once a day.' : `Checked about every ${Math.round(t.checkEvery)} days.`}</p>
          <div className="scroll"><table className="dense" style={{ marginTop: 12 }}>
            <thead><tr><th>Rule</th><th className="r">Expected profit</th><th className="r">Chance of profit</th><th className="r">Average of worst 5%</th><th className="r">Average days held</th><th>Compared with holding</th></tr></thead>
            <tbody>{t.results.map(r => (
              <tr key={r.label}><td>{r.label}</td><td className="r">{signedUsd(r.ev)}</td><td className="r">{pct(r.probProfit)}</td><td className="r">{usd(-r.tailLoss, 0)}</td><td className="r">{r.averageDays.toFixed(0)}</td>
                <td>{r.verdict === 'baseline' ? 'Your default' : r.verdict === 'no clear difference' ? 'No clear difference' : `${r.verdict === 'better' ? 'Better' : 'Worse'} by ${usd(Math.abs(r.gain), 0)}`}</td></tr>))}</tbody>
          </table></div>
          <p className="small quiet" style={{ marginTop: 8 }}>Uses 4,000 paths, so the first row can differ slightly from the ticket. Real stops can fill well below their level when a stock gaps.</p>
        </>
      )}
    </section>
  )
}

function NoTrade({ l, h, rank }: Props & { rank: ReactNode }) {
  const c = h.ranking.closest, sym = l.data.symbol
  return (
    <section>
      <div className="head call-row"><h2 className="call">No trade</h2>{rank}</div>
      <p className="prose">
        {h.ranking.considered === 0 && h.ranking.blocked > 0
          ? <>All {h.ranking.blocked} possible {sym} trades are outside <a href="#/mine">your limits</a>.</>
          : h.ranking.considered === 0
          ? `${sym} has no liquid options that last at least ${h.forecast.days} days. Try a shorter holding period.`
          : `None of ${h.ranking.considered} combinations is expected to return at least ${pct(l.cfg.ranking.minReturnOnRisk)} of the money at risk after costs. ${sym} options look fairly priced for this forecast.`}
        {h.ranking.considered > 0 && h.ranking.blocked > 0 && ` Another ${h.ranking.blocked} were skipped because of your limits.`}
      </p>
      {c && <p className="quiet prose" style={{ marginTop: 12 }}>The closest was a {c.kind.toLowerCase().replace('leaps', 'LEAPS')} ({toLegs(c.legs).map(legText).join('; ')}) with an expected return on risk of {signedPct(c.returnOnRisk)}.</p>}
    </section>
  )
}

function Payoff({ e, l, h }: Props & { e: Evaluated }) {
  const v = useCurves(e, { l, h }), spot = l.result.analysis.surface.spot, multi = e.legs.some(x => x.contract.expiry !== e.frontExpiry)
  const build = useCallback((c: Colors) => {
    const rule = { color: c.ink2, type: 'solid' as const, width: 1 }
    return {
      grid: { left: 8, right: 16, top: 28, bottom: 24, containLabel: true },
      tooltip: {
        ...tip(c), trigger: 'axis' as const,
        formatter: (p: unknown) => { const i = (p as { dataIndex: number }[])[0].dataIndex; return `Stock at ${usd(v.prices[i])}<br/>Planned exit ${signedUsd(v.exit[i])}<br/>Expiry ${signedUsd(v.expiry[i])}` },
      },
      xAxis: { type: 'value' as const, min: v.prices[0], max: v.prices[160], name: 'Stock price', nameLocation: 'middle' as const, nameGap: 28, ...axis(c), splitLine: { show: false }, axisLabel: { color: c.ink2, hideOverlap: true, showMinLabel: false, showMaxLabel: false, formatter: (x: number) => usd(x, 0) } },
      yAxis: { type: 'value' as const, ...axis(c), axisLabel: { color: c.ink2, formatter: (x: number) => usd(x, 0) } },
      series: [
        { type: 'line' as const, data: v.prices.map((p, i) => [p, v.exit[i]]), symbol: 'none', color: c.orange, lineStyle: { width: 3 }, markLine: { symbol: 'none', silent: true, lineStyle: rule, label: { formatter: 'Price now', color: c.ink2 }, data: [{ xAxis: spot }] } },
        { type: 'line' as const, data: v.prices.map((p, i) => [p, v.expiry[i]]), symbol: 'none', color: c.blue, lineStyle: { width: 2 }, markLine: { symbol: 'none', silent: true, lineStyle: rule, label: { show: false }, data: [{ yAxis: 0 }] } },
      ],
    }
  }, [v, spot])
  return (
    <section className="panel w8">
      <h2>Profit and loss by stock price</h2>
      <Chart build={build} height={320} label="Profit at the planned exit and at expiry, by stock price"
        legend={c => [{ color: c.orange, name: `Planned exit, ${day(e.exitDate, true)}`, line: true }, { color: c.blue, name: `${multi ? 'First expiry' : 'Expiry'}, ${day(e.frontExpiry, true)}`, line: true }]}
        table={{ head: ['Stock price', 'Planned exit', 'Expiry'], rows: v.prices.flatMap((p, i) => (i % 8 ? [] : [[usd(p), signedUsd(v.exit[i]), signedUsd(v.expiry[i])]])) }} />
    </section>
  )
}

function GreeksPanel({ e }: { e: Evaluated }) {
  const g = e.greeks, m = (x: number) => signedUsd(x, Math.abs(x) < 10 ? 2 : 0)
  const rows: [string, string, string][] = [
    ['Delta', m(g.delta), 'if the stock rises $1'],
    ['Gamma', g.gamma.toFixed(2).replace('-', '−'), 'change in delta per $1 move'],
    ['Theta', m(g.theta), 'per day from time passing'],
    ['Vega', m(g.vega), 'if implied volatility rises 1 point'],
    ['Rho', m(g.rho), 'if interest rates rise 1 point'],
  ]
  return (
    <section className="panel w4">
      <h2>Greeks</h2>
      <p className="quiet small">What one unit gains or loses today.</p>
      <table><tbody>{rows.map(([n, v, t]) => <tr key={n}><td><strong>{n}</strong><div className="small quiet">{t}</div></td><td className="r">{v}</td></tr>)}</tbody></table>
    </section>
  )
}

function Compare({ l, goal, now, onHorizon }: { l: Loaded; goal: Goal; now: string; onHorizon: (id: string) => void }) {
  const same = sorted(l.result.horizons[0], goal), longest = (x: Evaluated) => Math.max(...x.legs.map(y => y.contract.days))
  const groups = ([['Expires within 60 days', 0, 60], ['60 to 270 days', 60, 270], ['LEAPS, 270 days or more', 270, 9999]] as const)
    .map(([label, a, b]) => ({ label, e: same.find(x => longest(x) >= a && longest(x) < b) }))
  const cells = (e?: Evaluated) => e
    ? <><td>{e.kind} <span className="quiet">{shortLegs(toLegs(e.legs))}</span></td><td className="r">{usd(e.maxLoss, 0)}</td><td className="r">{signedPct(e.returnOnRisk)}</td><td className="r">{pct(e.probProfit)}</td><td className="r">{pct(e.tailLoss / e.maxLoss)}</td></>
    : <><td className="quiet">No trade</td><td /><td /><td /><td /></>
  const head = (first: string) => <thead><tr><th>{first}</th><th>Best trade</th><th className="r">Max loss</th><th className="r">Expected return on risk</th><th className="r">Chance of profit</th><th className="r">Risk lost in worst 5%</th></tr></thead>
  return (
    <section className="panel w12">
      <h2>Short-dated or LEAPS?</h2>
      <p className="quiet small">Best trade for each holding period. Longer holds tie up money longer, so weigh the return against the time.</p>
      <div className="scroll"><table className="dense" style={{ margin: '12px 0 24px' }}>{head('Holding period')}
        <tbody>{l.result.horizons.map(h => <tr key={h.id} className={h.id === now ? 'on' : ''}><td><button className="btn" onClick={() => onHorizon(h.id)}>{h.label}</button></td>{cells(sorted(h, goal)[0])}</tr>)}</tbody></table></div>
      <h3>Which option length suits a 2-3 week hold</h3>
      <div className="scroll"><table className="dense" style={{ marginTop: 8 }}>{head('Option length')}
        <tbody>{groups.map(g => <tr key={g.label}><td>{g.label}</td>{cells(g.e)}</tr>)}</tbody></table></div>
    </section>
  )
}
