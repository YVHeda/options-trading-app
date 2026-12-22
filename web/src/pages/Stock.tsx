import { useCallback, useMemo } from 'react'
import macro from '../../../config/macro_events.json'
import { atmVol } from '../engine/ivSurface.ts'
import { addDays, daysBetween } from '../engine/math.ts'
import { Board, Sheet } from '../ui/Board.tsx'
import { axis, Chart, tip, type Colors } from '../ui/Chart.tsx'
import { day, pct, signedPct, usd } from '../ui/format.ts'
import type { Loaded } from '../ui/state.ts'
import type { HorizonResult } from '../worker.ts'

interface Props { l: Loaded; h: HorizonResult }
const minus = (x: number) => x.toFixed(2).replace('-', '−')

export function Stock({ l, h }: Props) {
  const { data: d, result: { analysis: a } } = l, f = h.forecast, exit = addDays(d.asOf, f.days)
  return (
    <>
      <Board>
        <p className="lead">
          By {day(exit, true)} the model’s middle outcome for {d.symbol} is <strong>{usd(f.median)}</strong> ({signedPct(f.median / f.spot - 1)}), with an 80% chance of landing between <strong>{usd(f.range80[0])}</strong> and <strong>{usd(f.range80[1])}</strong>.
          {f.earnings.inside && ` Earnings on ${day(d.catalysts.nextEarnings!)} fall inside this window and typically move the stock about ${pct(f.earnings.move, 1)}.`}
        </p>
        <Fan l={l} h={h} />
      </Board>
      <Sheet><div className="grid">
      <Drivers l={l} h={h} />
      <Distribution h={h} />
      <section className="panel w4">
        <h2>Graham value</h2>
        {a.graham.applicable ? <Graham l={l} /> : <p className="quiet">{a.graham.reason}. The value input is off for this stock.</p>}
        {a.over.flagged && <p style={{ marginTop: 12 }}><strong>Possible overreaction.</strong> The last month’s move is {Math.abs(a.over.z).toFixed(1)} times its normal size with no earnings report behind it.</p>}
      </section>
      {a.surface.smiles.length > 0 && <Skew l={l} h={h} />}
      <Term l={l} />
      <section className="panel w7">
        <h2>Recent headlines</h2>
        {d.sentimentSource !== 'finbert' && <p className="quiet small">Headline scoring did not run in this refresh, so news has no effect on the forecast.</p>}
        {d.news.length === 0 && <p className="quiet">Yahoo has no recent headlines naming this company.</p>}
        <ul className="news">{d.news.slice(0, 8).map(n => (
          <li key={n.title + n.time}>
            {n.url ? <a href={n.url} target="_blank" rel="noopener noreferrer">{n.title}</a> : n.title}
            <div className="small quiet">{n.publisher}, {day(n.time)}{n.score !== null && `. Tone: ${n.score > 0.25 ? 'positive' : n.score < -0.25 ? 'negative' : 'neutral'} (${minus(n.score)})`}</div>
          </li>))}</ul>
      </section>
      <Catalysts l={l} exit={exit} />
      </div></Sheet>
    </>
  )
}

function Fan({ l, h }: Props) {
  const { data: d } = l, f = h.forecast, past = Math.min(d.dates.length, Math.max(40, Math.round(f.days * 0.9)))
  const build = useCallback((c: Colors) => {
    const n = d.closes.length, scale = d.price / d.closes[n - 1]
    const at = f.fan.map(p => addDays(d.asOf, Math.round(p.day)))
    const hist: [string, number][] = d.dates.slice(-past).map((x, i): [string, number] => [x, d.closes[n - past + i] * scale]).filter(x => x[0] < at[0])
    hist.push([at[0], d.price])
    const line = (i: number) => f.fan.map((p, k) => [at[k], p.q[i]])
    const band = (lo: number, hi: number, color: string, stack: string) => [
      { type: 'line' as const, stack, data: line(lo), symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
      { type: 'line' as const, stack, data: f.fan.map((p, k) => [at[k], p.q[hi] - p.q[lo]]), symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color, opacity: 1 }, silent: true },
    ]
    return {
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      tooltip: {
        ...tip(c), trigger: 'axis' as const,
        formatter: (ps: unknown) => {
          const t = Number((ps as { axisValue: number }[])[0]?.axisValue), gap = (x: string) => Math.abs(Date.parse(x) - t)
          if (t < Date.parse(at[0])) {
            const p = hist.reduce((a, b) => (gap(b[0]) < gap(a[0]) ? b : a))
            return `${day(p[0], true)}<br/>${usd(p[1])}`
          }
          const k = at.reduce((a, x, i) => (gap(x) < gap(at[a]) ? i : a), 0), q = f.fan[k].q
          return `${day(at[k], true)}<br/>Middle ${usd(q[3])}<br/>50%: ${usd(q[2])} to ${usd(q[4])}<br/>80%: ${usd(q[1])} to ${usd(q[5])}<br/>95%: ${usd(q[0])} to ${usd(q[6])}`
        },
      },
      xAxis: { type: 'time' as const, ...axis(c), splitLine: { show: false } },
      yAxis: { type: 'value' as const, scale: true, ...axis(c), axisLabel: { color: c.ink2, formatter: (v: number) => usd(v, 0) } },
      series: [
        ...band(0, 6, c.band1, 'b95'), ...band(1, 5, c.band2, 'b80'), ...band(2, 4, c.band3, 'b50'),
        { type: 'line' as const, data: line(3), symbol: 'none', lineStyle: { width: 2, color: c.ink }, z: 5 },
        { type: 'line' as const, data: hist, symbol: 'none', lineStyle: { width: 2, color: c.ink2 }, z: 5 },
      ],
    }
  }, [d, f, past])
  return (
    <section style={{ marginTop: 28 }}>
      <h2 className="sr">Where the price could go</h2>
      <Chart build={build} height={360} label={`Price history and simulated range for ${d.symbol}`}
        legend={c => [{ color: c.ink2, name: 'Past price', line: true }, { color: c.ink, name: 'Middle outcome', line: true }, { color: c.band3, name: '50% range' }, { color: c.band2, name: '80% range' }, { color: c.band1, name: '95% range' }]}
        table={{ head: ['Date', '2.5%', '10%', '25%', 'Middle', '75%', '90%', '97.5%'], rows: f.fan.map(p => [day(addDays(d.asOf, Math.round(p.day)), true), ...p.q.map(x => usd(x))]) }} />
    </section>
  )
}

function Drivers({ l, h }: Props) {
  const { analysis: a } = l.result, f = h.forecast, on = l.cfg.tilts.momentum.enabled
  const items = useMemo(() => [
    { name: 'Interest less dividends', v: f.carry },
    { name: on ? 'Momentum' : 'Momentum (off)', v: f.tilts.momentum },
    { name: 'Graham value', v: f.tilts.value },
    { name: 'News', v: f.tilts.news },
  ], [f, on])
  const build = useCallback((c: Colors) => {
    const m = Math.max(0.004, ...items.map(i => Math.abs(i.v))) * 1.9
    return {
      grid: { left: 8, right: 8, top: 4, bottom: 4, containLabel: true },
      tooltip: { ...tip(c), trigger: 'item' as const, formatter: (p: unknown) => { const i = items[(p as { dataIndex: number }).dataIndex]; return `${i.name}: ${signedPct(i.v, 2)}` } },
      xAxis: { type: 'value' as const, min: -m, max: m, ...axis(c), axisLabel: { show: false }, splitNumber: 2 },
      yAxis: { type: 'category' as const, inverse: true, data: items.map(i => i.name), ...axis(c), axisLabel: { color: c.ink, fontSize: 13 } },
      series: [{
        type: 'bar' as const, barWidth: 14,
        data: items.map(i => ({
          value: i.v, itemStyle: { color: i.v >= 0 ? c.blue : c.red, borderRadius: i.v >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] },
          label: { show: true, position: i.v >= 0 ? 'right' as const : 'left' as const, color: c.ink, formatter: signedPct(i.v, 2) },
        })),
      }],
    }
  }, [items])
  return (
    <section className="panel w4">
      <h2>What moves the forecast</h2>
      <p className="quiet small">Effect of each input on the average price by the exit date.</p>
      <Chart build={build} height={190} label="Contribution of each forecast input" table={{ head: ['Input', 'Effect'], rows: items.map(i => [i.name, signedPct(i.v, 2)]) }} />
      <div className="stack small" style={{ marginTop: 14 }}>
        <p>Momentum score {minus(a.momentum.score)} on a −1 to +1 scale.{!on && ' Not used.'}</p>
        <p>{l.data.sentimentSource === 'finbert' ? `News score ${minus(a.news)}.` : 'News score unavailable.'} News can move the average by at most {pct(l.cfg.tilts.news.cap * f.sigma, 1)}.</p>
        <p>{a.surface.smiles.length ? `Volatility ${pct(f.vol.forecast)}: options imply ${pct(f.vol.implied)}, history suggests ${pct(f.vol.realized)}.` : `Volatility ${pct(f.vol.forecast)}, from the stock’s own history.`}</p>
      </div>
    </section>
  )
}

function Distribution({ h }: { h: HorizonResult }) {
  const { bins, forecast: f } = h, same = Math.abs(f.tilts.news) < 1e-4
  const build = useCallback((c: Colors) => ({
    grid: { left: 8, right: 12, top: 24, bottom: 4, containLabel: true },
    tooltip: {
      ...tip(c), trigger: 'axis' as const,
      formatter: (p: unknown) => { const i = (p as { dataIndex: number }[])[0].dataIndex; return `Around ${usd(bins.x[i])}<br/>With news ${pct(bins.withNews[i], 1)}<br/>Without news ${pct(bins.withoutNews[i], 1)}` },
    },
    xAxis: { type: 'category' as const, data: bins.x.map(x => usd(x, 0)), ...axis(c) },
    yAxis: { type: 'value' as const, ...axis(c), axisLabel: { color: c.ink2, formatter: (v: number) => pct(v) } },
    series: [
      { type: 'bar' as const, data: bins.withNews, color: c.blue, barCategoryGap: '12%', itemStyle: { borderRadius: [2, 2, 0, 0] } },
      { type: 'line' as const, step: 'middle' as const, data: bins.withoutNews, symbol: 'none', color: c.orange, lineStyle: { width: 2 } },
    ],
  }), [bins])
  return (
    <section className="panel w8">
      <h2>Chance of each ending price</h2>
      <p className="quiet small">{pct(f.probUp)} chance of ending above today’s price. {same ? 'News currently has almost no effect.' : `News moves the middle outcome from ${usd(f.noNewsMedian)} to ${usd(f.median)}.`}</p>
      <Chart build={build} height={250} label="Distribution of simulated ending prices, with and without news"
        legend={c => [{ color: c.blue, name: 'With news' }, { color: c.orange, name: 'Without news', line: true }]}
        table={{ head: ['Price around', 'With news', 'Without news'], rows: bins.x.map((x, i) => [usd(x), pct(bins.withNews[i], 1), pct(bins.withoutNews[i], 1)]) }} />
    </section>
  )
}

function Graham({ l }: { l: Loaded }) {
  const g = l.result.analysis.graham, price = l.data.price
  const items = useMemo(() => [
    { name: 'Price now', v: price, me: true }, { name: 'Graham value', v: g.value, me: false },
    ...(g.number !== null ? [{ name: 'Graham Number', v: g.number, me: false }] : []),
  ], [g, price])
  const build = useCallback((c: Colors) => ({
    grid: { left: 8, right: 70, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...tip(c), trigger: 'item' as const, valueFormatter: (v: unknown) => usd(Number(v)) },
    xAxis: { type: 'value' as const, min: 0, ...axis(c), axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category' as const, inverse: true, data: items.map(i => i.name), ...axis(c), axisLabel: { color: c.ink, fontSize: 13 } },
    series: [{
      type: 'bar' as const, barWidth: 16, data: items.map(i => ({ value: i.v, itemStyle: { color: i.me ? c.ink2 : c.blue, borderRadius: [0, 4, 4, 0] } })),
      label: { show: true, position: 'right' as const, color: c.ink, formatter: (p: { value: unknown }) => usd(Number(p.value), 0) },
    }],
  }), [items])
  return (
    <>
      <p className="quiet small">{g.marginOfSafety > 0
        ? `Graham value is ${pct(g.marginOfSafety)} above the price: a margin of safety that lifts long-horizon forecasts.`
        : 'No margin of safety. Graham would not buy here, but that alone is no reason to bet on a fall, so it does not lower the forecast.'}</p>
      <Chart build={build} height={150} label="Price compared with Graham value" />
      <p className="small quiet">Averaged EPS {usd(g.normalizedEps)}, growth {g.growth.toFixed(1)}%, bond yield {g.bondYield.toFixed(1)}%. The Graham Number is a stricter ceiling that uses book value.</p>
    </>
  )
}

function Skew({ l, h }: Props) {
  const s = l.result.analysis.surface, days = h.forecast.days
  const m = useMemo(() => (s.smiles.length ? s.smiles.reduce((a, b) => (Math.abs(b.days - days) < Math.abs(a.days - days) ? b : a)) : null), [s, days])
  const build = useCallback((c: Colors) => ({
    grid: { left: 8, right: 16, top: 28, bottom: 24, containLabel: true },
    tooltip: { ...tip(c), trigger: 'axis' as const, formatter: (p: unknown) => { const v = (p as { value: number[] }[])[0].value; return `Strike ${usd(v[0])}<br/>Implied volatility ${pct(v[1], 1)}` } },
    xAxis: { type: 'value' as const, scale: true, name: 'Strike', nameLocation: 'middle' as const, nameGap: 28, ...axis(c), splitLine: { show: false }, axisLabel: { color: c.ink2, hideOverlap: true, formatter: (v: number) => usd(v, 0) } },
    yAxis: { type: 'value' as const, scale: true, ...axis(c), axisLabel: { color: c.ink2, formatter: (v: number) => pct(v) } },
    series: [{
      type: 'line' as const, data: m?.points.map(p => [p.strike, p.iv]) ?? [], color: c.blue, symbol: 'circle', symbolSize: 5, lineStyle: { width: 2 },
      markLine: { symbol: 'none', silent: true, lineStyle: { color: c.ink2, type: 'solid' as const, width: 1 }, label: { formatter: 'Price now', color: c.ink2 }, data: [{ xAxis: s.spot }] },
    }],
  }), [m, s])
  if (!m) return <section className="panel"><h2>Volatility skew</h2><p className="quiet">No usable option quotes.</p></section>
  const k = m.skew25
  return (
    <section className="panel w4">
      <h2>Volatility skew, {day(m.expiry, true)} expiry</h2>
      <p className="quiet small">{k === null ? 'Too few quotes to measure skew.'
        : k > 0.02 ? `Downside puts cost ${(k * 100).toFixed(1)} volatility points more than matching calls: traders are paying for protection.`
        : k < -0.01 ? 'Calls cost more than matching puts: traders are chasing upside.' : 'Puts and calls are priced about evenly.'}</p>
      <Chart build={build} height={250} label="Implied volatility by strike" table={{ head: ['Strike', 'Implied volatility', 'From'], rows: m.points.map(p => [usd(p.strike), pct(p.iv, 1), p.right]) }} />
    </section>
  )
}

function Term({ l }: { l: Loaded }) {
  const s = l.result.analysis.surface, e = l.data.catalysts.nextEarnings
  const build = useCallback((c: Colors) => ({
    grid: { left: 8, right: 16, top: 28, bottom: 24, containLabel: true },
    tooltip: { ...tip(c), trigger: 'axis' as const, formatter: (p: unknown) => { const v = (p as { value: number[] }[])[0].value; return `${v[0]} days<br/>Implied volatility ${pct(v[1], 1)}` } },
    xAxis: { type: 'value' as const, name: 'Days to expiry', nameLocation: 'middle' as const, nameGap: 28, ...axis(c), splitLine: { show: false } },
    yAxis: { type: 'value' as const, scale: true, ...axis(c), axisLabel: { color: c.ink2, formatter: (v: number) => pct(v, 1) } },
    series: [{
      type: 'line' as const, data: s.smiles.map(m => [m.days, m.atm]), color: c.blue, symbol: 'circle', symbolSize: 8, lineStyle: { width: 2 },
      markLine: { symbol: 'none', silent: true, lineStyle: { color: c.ink2, type: 'solid' as const, width: 1 }, label: { formatter: 'Earnings', color: c.ink2 }, data: s.earningsDays !== null ? [{ xAxis: s.earningsDays }] : [] },
    }],
  }), [s])
  if (!s.smiles.length) return null
  return (
    <section className="panel w4">
      <h2>Volatility by expiry</h2>
      <p className="quiet small">{s.earningsMove > 0.005 && e
        ? `Options price in a ${pct(s.earningsMove, 1)} move for earnings on ${day(e)}. That premium disappears once results are out.`
        : `One-month options imply ${pct(atmVol(s, 30))} annual volatility.`}</p>
      <Chart build={build} height={250} label="At-the-money implied volatility by days to expiry" table={{ head: ['Expiry', 'Days', 'Implied volatility'], rows: s.smiles.map(m => [day(m.expiry, true), m.days, pct(m.atm, 1)]) }} />
    </section>
  )
}

function Catalysts({ l, exit }: { l: Loaded; exit: string }) {
  const { catalysts: c, asOf, putCall } = l.data, today = asOf.slice(0, 10), min = addDays(today, 60), last = exit > min ? exit : min
  const list = [
    ...(c.nextEarnings ? [{ d: c.nextEarnings, t: `${l.data.symbol} earnings${c.earningsEstimated ? ' (estimated date)' : ''}` }] : []),
    ...(c.exDividend ? [{ d: c.exDividend, t: 'Ex-dividend date' }] : []),
    ...Object.entries(macro.events).flatMap(([t, ds]) => ds.map(d => ({ d, t }))),
  ].filter(x => x.d >= today && x.d <= last).sort((a, b) => a.d.localeCompare(b.d)).slice(0, 10)
  return (
    <section className="panel w5">
      <h2>Upcoming catalysts</h2>
      <table><tbody>{list.map(x => (
        <tr key={x.d + x.t}><td>{day(x.d, true)}</td><td>{x.t}{x.d <= exit && <div className="small quiet">During the hold</div>}</td><td className="r quiet">{daysBetween(today, x.d)} days</td></tr>))}</tbody></table>
      {!list.length && <p className="quiet">Nothing scheduled in this window.</p>}
      <p className="small quiet" style={{ marginTop: 10 }}>Put/call ratio for {l.data.symbol}: {putCall.volume?.toFixed(2) ?? 'n/a'} by volume, {putCall.openInterest?.toFixed(2) ?? 'n/a'} by open interest.</p>
    </section>
  )
}
