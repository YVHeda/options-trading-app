import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type { Summary, SummaryRow } from '../engine/summary.ts'
import { axis, Chart, tip, type Colors } from '../ui/Chart.tsx'
import { day, pct, signedPct, usd } from '../ui/format.ts'

const ADD = 'https://github.com/YVHeda/options-trading-app/actions/workflows/add-ticker.yml'
interface Col { key: string; label: string; value: (r: SummaryRow) => number | string | null; show: (r: SummaryRow) => ReactNode; right?: boolean; title?: string }
const COLS: Col[] = [
  { key: 'symbol', label: 'Stock', value: r => r.symbol, show: r => <><a href={`#/${r.symbol}/forecast`}><strong>{r.symbol}</strong></a> <span className="quiet">{r.name}</span></> },
  { key: 'price', label: 'Price', right: true, value: r => r.price, show: r => usd(r.price) },
  { key: 'change', label: 'Today', right: true, value: r => r.change, show: r => (r.change === null ? 'n/a' : <span className={r.change >= 0 ? 'gain' : 'loss'}>{signedPct(r.change)}</span>) },
  { key: 'momentum', label: 'Momentum', right: true, title: '−1 to +1, adjusted for volatility', value: r => r.momentum, show: r => <>{r.momentum.toFixed(2).replace('-', '−')}{r.overreaction && <div className="small quiet">overreaction?</div>}</> },
  { key: 'mos', label: 'Graham margin', right: true, title: 'Graham value relative to price', value: r => r.marginOfSafety, show: r => (r.marginOfSafety === null ? 'n/a' : signedPct(r.marginOfSafety, 0)) },
  { key: 'iv', label: 'Implied vol', right: true, value: r => r.iv30, show: r => (r.iv30 === null ? 'n/a' : pct(r.iv30)) },
  { key: 'gap', label: 'vs realized', right: true, title: 'Implied relative to realized volatility. Positive means options look expensive', value: r => r.volGap, show: r => signedPct(r.volGap, 0) },
  { key: 'earnings', label: 'Earnings', value: r => r.nextEarnings, show: r => (r.nextEarnings ? day(r.nextEarnings) : 'n/a') },
  { key: 'pick', label: 'Best 2-3 week trade', value: r => r.pick?.returnOnRisk ?? null, show: r => (r.pick ? <a href={`#/${r.symbol}/strategy`}>{r.pick.kind}, {signedPct(r.pick.returnOnRisk)} expected</a> : <span className="quiet">No trade</span>) },
]

export function Market({ s }: { s: Summary }) {
  const g = s.regime, [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: 'pick', dir: -1 }), [q, setQ] = useState('')
  const mood = g.score > 0.35 ? 'calm' : g.score > 0.1 ? 'mildly supportive' : g.score > -0.1 ? 'mixed' : g.score > -0.35 ? 'cautious' : 'stressed'
  const trades = s.rows.filter(r => r.pick).length
  const rows = useMemo(() => {
    const col = COLS.find(c => c.key === sort.key)!, t = q.trim().toLowerCase()
    return s.rows.filter(r => !t || `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(t)).sort((a, b) => {
      const x = col.value(a), y = col.value(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [s, sort, q])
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
    <div className="grid">
      <section className="w12" style={{ marginBottom: 4 }}>
        <h1>The market looks {mood}</h1>
        <p className="lead" style={{ marginTop: 8 }}>
          {trades} of {s.rows.length} tracked stocks {trades === 1 ? 'has' : 'have'} a 2-3 week options trade that clears costs.{trades < s.rows.length / 2 && ' That is normal: most options are priced about right most of the time.'}
        </p>
      </section>
      <section className="panel w7">
        <h2>Risk appetite: {g.score >= 0 ? '+' : '−'}{Math.abs(g.score).toFixed(2)} on a −1 to +1 scale</h2>
        <p className="quiet small">Sets how volatile the simulation is and how far momentum is trusted. It never sets a price target.</p>
        <Chart build={bars} height={230} label="Market risk indicators from risk-off to risk-on"
          table={{ head: ['Indicator', 'Reading', 'Score', 'Meaning'], rows: g.parts.map(p => [p.label, p.value, p.id === 'crowding' ? 'not scored' : p.score.toFixed(2), p.note]) }} />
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
          <div className="pick" style={{ width: 'auto' }}>
            <input type="search" aria-label="Filter stocks" placeholder="Filter by name or sector" value={q} onChange={e => setQ(e.target.value)} />
            <a href={ADD}>Add a stock</a>
          </div>
        </div>
        <div className="scroll">
          <table className="dense">
            <thead><tr>{COLS.map(c => (
              <th key={c.key} className={c.right ? 'r' : ''} title={c.title} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                <button onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (sort.dir === 1 ? -1 : 1) : c.right || c.key === 'pick' ? -1 : 1 })}>
                  {c.label}<span aria-hidden="true">{sort.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                </button>
              </th>))}</tr></thead>
            <tbody>{rows.map(r => <tr key={r.symbol}>{COLS.map(c => <td key={c.key} className={c.right ? 'r' : ''}>{c.show(r)}</td>)}</tr>)}</tbody>
          </table>
          {!rows.length && <p className="quiet" style={{ padding: 12 }}>No tracked stock matches “{q}”.</p>}
        </div>
      </section>
    </div>
  )
}
