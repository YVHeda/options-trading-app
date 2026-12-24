import vol from '../../../config/volatility_test.json'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type { PickLine, Summary, SummaryRow } from '../engine/summary.ts'
import { AddStock } from '../ui/AddStock.tsx'
import { Banner } from '../ui/Banner.tsx'
import { Board, QuoteBoard, Sheet } from '../ui/Board.tsx'
import { axis, Chart, tip, type Colors } from '../ui/Chart.tsx'
import { levelOf } from '../engine/strategies.ts'
import { Swap } from '../ui/Icon.tsx'
import { day, pct, signedPct, usd } from '../ui/format.ts'
import type { Mine, Settings } from '../ui/state.ts'

interface Col { key: string; label: string; value: (r: SummaryRow) => number | string | null; show: (r: SummaryRow) => ReactNode; right?: boolean; title?: string }
const allowed = (p: PickLine | null, s: Settings) => !!p && s.levels.includes(levelOf(p.kind)) && (s.maxTrade === null || p.maxLoss <= s.maxTrade)
const trade = (r: SummaryRow, p: PickLine | null, s: Settings) => !p ? <span className="quiet">None</span>
  : allowed(p, s) ? <a className="trade" href={`#/${r.symbol}/strategy`}><span>{p.kind}</span><span>{signedPct(p.returnOnRisk)}</span></a>
  : <a className="trade out" href={`#/${r.symbol}/strategy`} title={`${p.kind}, ${signedPct(p.returnOnRisk)} expected`}>Outside your limits</a>
const SHOWN = 25
/** 'all', 'trades', a tag, or a sector. */
type Show = string
const columns = (s: Settings): Col[] => [
  { key: 'symbol', label: 'Stock', value: r => r.symbol, show: r => <span className="name" title={r.name}><a href={`#/${r.symbol}/forecast`}><strong>{r.symbol}</strong></a> <span className="quiet">{r.name}</span></span> },
  { key: 'price', label: 'Price', right: true, value: r => r.price, show: r => usd(r.price) },
  { key: 'change', label: 'Today', right: true, value: r => r.change, show: r => (r.change === null ? 'n/a' : <span className={r.change >= 0 ? 'gain' : 'loss'}>{signedPct(r.change)}</span>) },
  { key: 'momentum', label: 'Momentum', right: true, title: '−1 to +1, adjusted for volatility', value: r => r.momentum, show: r => <>{r.overreaction && <span className="quiet">overreaction? </span>}{r.momentum.toFixed(2).replace('-', '−')}</> },
  { key: 'mos', label: 'Graham margin', right: true, title: 'Graham value relative to price', value: r => r.marginOfSafety, show: r => (r.marginOfSafety === null ? 'n/a' : signedPct(r.marginOfSafety, 0)) },
  { key: 'iv', label: 'Implied vol', right: true, value: r => r.iv30, show: r => (r.iv30 === null ? 'n/a' : pct(r.iv30)) },
  { key: 'gap', label: 'vs realized', right: true, title: 'Implied relative to realized volatility. Positive means options look expensive', value: r => r.volGap, show: r => signedPct(r.volGap, 0) },
  { key: 'pc', label: 'Put/call', right: true, title: 'Puts traded per call today. Above 1 means more puts', value: r => r.putCall, show: r => r.putCall?.toFixed(2) ?? 'n/a' },
  { key: 'earnings', label: 'Earnings', value: r => r.nextEarnings, show: r => (r.nextEarnings ? day(r.nextEarnings) : 'n/a') },
  { key: 'pick', label: 'Directional trade', title: 'Best 2-3 week trade that relies on where the stock goes', value: r => r.picks.directional?.returnOnRisk ?? null, show: r => trade(r, r.picks.directional, s) },
  { key: 'vol', label: 'Volatility trade', title: 'Best 2-3 week trade that relies on options looking mispriced', value: r => r.picks.volatility?.returnOnRisk ?? null, show: r => trade(r, r.picks.volatility, s) },
]

export function Market({ s, mine }: { s: Summary; mine: Mine }) {
  const g = s.regime, [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: 'vol', dir: -1 }), [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('all'), [more, setMore] = useState(false), cols = useMemo(() => columns(mine.settings), [mine.settings])
  const mood = g.score > 0.35 ? 'calm' : g.score > 0.1 ? 'mildly supportive' : g.score > -0.1 ? 'mixed' : g.score > -0.35 ? 'cautious' : 'stressed'
  const trades = s.rows.filter(r => r.picks.directional || r.picks.volatility).length, directional = s.rows.filter(r => r.picks.directional).length
  const rows = useMemo(() => {
    const col = cols.find(c => c.key === sort.key)!, t = q.trim().toLowerCase()
    const keep = (r: SummaryRow) => show === 'all' || (show === 'trades' ? allowed(r.picks.directional, mine.settings) || allowed(r.picks.volatility, mine.settings) : r.sector === show || r.tag === show)
    return s.rows.filter(keep).filter(r => !t || `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(t)).sort((a, b) => {
      const x = col.value(a), y = col.value(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [s, sort, q, show, cols, mine.settings])
  const sectors = useMemo(() => [...new Set(s.rows.map(r => r.sector))].filter(x => x !== 'Fund').sort(), [s])
  const crowd = g.parts.find(p => p.id === 'crowding')!
  const curve = useCallback((c: Colors) => ({
    grid: { left: 8, right: 24, top: 24, bottom: 4, containLabel: true },
    tooltip: { ...tip(c), trigger: 'axis' as const, valueFormatter: (v: unknown) => Number(v).toFixed(1) },
    xAxis: { type: 'category' as const, data: g.vixCurve.map(v => v.label), ...axis(c) },
    yAxis: { type: 'value' as const, scale: true, ...axis(c) },
    series: [{
      name: 'VIX', type: 'line' as const, data: g.vixCurve.map(v => +v.value.toFixed(2)), symbolSize: 9, symbol: 'circle', lineStyle: { width: 2 }, color: c.blue,
      label: { show: true, color: c.ink, formatter: (p: { value: unknown }) => Number(p.value).toFixed(1) },
    }],
  }), [g])
  const bars = useCallback((c: Colors) => {
    const scored = g.parts.filter(p => p.id !== 'crowding')
    return {
      grid: { left: 8, right: 24, top: 8, bottom: 4, containLabel: true },
      tooltip: { ...tip(c), trigger: 'item' as const, formatter: (p: unknown) => { const x = scored[(p as { dataIndex: number }).dataIndex]; return `${x.label}: ${x.value}<br/>${x.note}` } },
      xAxis: { type: 'value' as const, min: -1, max: 1, ...axis(c), axisLabel: { color: c.ink2, formatter: (v: number) => (v === -1 ? 'Risk-off' : v === 1 ? 'Risk-on' : v === 0 ? 'Neutral' : '') } },
      yAxis: { type: 'category' as const, inverse: true, data: scored.map(p => p.label), ...axis(c), axisLabel: { color: c.ink, fontSize: 13 } },
      series: [{ type: 'bar' as const, barWidth: 12, data: scored.map(p => ({ value: +p.score.toFixed(3), itemStyle: { color: p.score >= 0 ? c.blue : c.red, borderRadius: p.score >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } })) }],
    }
  }, [g])

  return (
    <>
      <Board>
        <h1>The market looks {mood}</h1>
        <p className="lead">
          {trades} of {s.rows.length} tracked stocks {trades === 1 ? 'has' : 'have'} a 2-3 week options trade that clears costs: {directional} directional, {trades - directional} on volatility alone.{trades < s.rows.length / 2 && ' That is normal: most options are priced about right most of the time.'}
        </p>
        {trades > directional && <div className="prose" style={{ marginTop: 20 }}><Banner><strong>Do not rely on the volatility trades.</strong> In our history test, options that looked cheap still turned out too expensive {pct(1 - vol.cheap.all.won)} of the time. <a href="#/method">See the test</a>.</Banner></div>}
        <QuoteBoard rows={s.rows} />
      </Board>
      <Sheet><div className="grid">
      <section className="panel w7">
        <h2>Risk appetite: {g.score >= 0 ? '+' : '−'}{Math.abs(g.score).toFixed(2)} on a −1 to +1 scale</h2>
        <p className="quiet small">Sets how volatile the simulation is and how far momentum is trusted. It never sets a price target.</p>
        <Chart build={bars} height={230} label="Market risk indicators from risk-off to risk-on"
          table={{ head: ['Indicator', 'Reading', 'Score', 'Meaning'], rows: g.parts.map(p => [p.label, p.value, p.id === 'crowding' ? 'not scored' : p.score.toFixed(2).replace('-', '−'), p.note]) }} />
        <p className="small quiet" style={{ marginTop: 8 }}>Momentum crowding: {crowd.value}. {crowd.note}.</p>
      </section>
      <section className="panel w5">
        <h2>VIX term structure</h2>
        <p className="quiet small">{g.vixCurve[2].value >= g.vixCurve[1].value ? 'Rising: traders expect no immediate shock.' : 'Inverted: traders are paying up for near-term protection.'}</p>
        <Chart build={curve} height={260} label="Expected S&P 500 volatility by time horizon" table={{ head: ['Horizon', 'VIX'], rows: g.vixCurve.map(v => [v.label, v.value.toFixed(2)]) }} />
      </section>
      <section className="panel w12">
        <div className="head" style={{ marginBottom: 12, alignItems: 'center' }}>
          <h2>Tracked stocks</h2>
          <div className="pick" style={{ width: 'auto', flexWrap: 'wrap' }}>
            <select aria-label="Kind of stock to show" value={sectors.includes(show) || show === 'Fund' ? 'all' : show} onChange={e => { setShow(e.target.value as Show); setMore(false) }}>
              <option value="all">Any kind</option><option value="trades">Trades within my limits</option><option>Evergreen</option><option>Cyclical or growth</option>
            </select>
            <input type="search" aria-label="Filter stocks" placeholder="Filter by name or sector" value={q} onChange={e => setQ(e.target.value)} />
          </div>
        </div>
        <div className="chips" role="group" aria-label="Sector">
          {[['all', 'All', s.rows.length] as const, ...sectors.map(x => [x, x, s.rows.filter(r => r.sector === x).length] as const), ['Fund', 'Funds', s.rows.filter(r => r.sector === 'Fund').length] as const].map(([id, label, n]) =>
            <button key={id} aria-pressed={show === id} onClick={() => { setShow(id); setMore(false) }}>{label} <span>{n}</span></button>)}
        </div>
        <div className="scroll">
          <table className="dense bars rows">
            <thead><tr>{cols.map(c => (
              <th key={c.key} className={c.right ? 'r' : ''} title={c.title} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                <button onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (sort.dir === 1 ? -1 : 1) : c.right || c.key === 'pick' || c.key === 'vol' ? -1 : 1 })}>
                  {c.label}{sort.key === c.key && <Swap on={sort.dir === -1} a="up" b="down" />}
                </button>
              </th>))}</tr></thead>
            <tbody>{(more ? rows : rows.slice(0, SHOWN)).map(r => <tr key={r.symbol}>{cols.map(c => <td key={c.key} className={c.right ? 'r' : ''}>{c.show(r)}</td>)}</tr>)}</tbody>
          </table>
          {!rows.length && <p className="quiet" style={{ padding: 12 }}>{q ? `No loaded stock matches “${q}”. You can add it below.` : 'Nothing matches this filter right now.'}</p>}
        </div>
        {!more && rows.length > SHOWN && <button className="btn" style={{ marginTop: 16 }} onClick={() => setMore(true)}>Show all {rows.length}</button>}
      </section>
      <section className="panel w12">
        <h2>Add a stock</h2>
        <p className="quiet small" style={{ marginBottom: 16 }}>Any US-listed stock or fund priced in dollars, whether or not it passes the screen.</p>
        <AddStock s={s} />
      </section>
      </div></Sheet>
    </>
  )
}
