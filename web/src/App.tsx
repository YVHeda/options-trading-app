import { useEffect, useState } from 'react'
import type { Summary } from './engine/summary.ts'
import { Market } from './pages/Market.tsx'
import { Mine as MinePage } from './pages/Mine.tsx'
import { Method } from './pages/Method.tsx'
import { Scenarios } from './pages/Scenarios.tsx'
import { Stock } from './pages/Stock.tsx'
import { Strategy } from './pages/Strategy.tsx'
import { Board, Sheet } from './ui/Board.tsx'
import { hoursSince, signedPct, stamp, usd } from './ui/format.ts'
import { baseConfig, getJson, useAnalysis, useMine, useStored, type Mine } from './ui/state.ts'

const ADD = 'https://github.com/YVHeda/options-trading-app/actions/workflows/add-ticker.yml'
const TABS = [['forecast', 'Forecast'], ['strategy', 'Strategy'], ['scenarios', 'Scenarios']] as const
const HORIZONS = baseConfig.horizons.map(h => h.id)

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/')
  const [r, set] = useState(read)
  useEffect(() => {
    const f = () => { set(read()); scrollTo(0, 0) }
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return r
}

export function App() {
  const [first, tab = 'forecast'] = useRoute()
  const [summary, setSummary] = useState<Summary>(), [error, setError] = useState(''), mine = useMine()
  useEffect(() => { getJson<Summary>('summary.json').then(setSummary, e => setError(e.message)) }, [])
  const row = summary?.rows.find(r => r.symbol === first)
  const page = first === 'method' ? 'method' : first === 'mine' ? 'mine' : first && first !== 'market' ? 'stock' : 'market'
  useEffect(() => { document.title = row ? `${row.symbol} ${tab} | Options Desk` : 'Options Desk' }, [row, tab])

  return (
    <>
      <header className="top board"><div className="in top-in">
        <a className="brand" href="#/market">Options Desk</a>
        <nav aria-label="Main">
          <a href="#/market" aria-current={page === 'market' ? 'page' : undefined}>Market</a>
          <a href="#/method" aria-current={page === 'method' ? 'page' : undefined}>Method and record</a>
          <a href="#/mine" aria-current={page === 'mine' ? 'page' : undefined}>My limits and trades</a>
        </nav>
        {summary && (
          <Search key={first} s={summary} tab={page === 'stock' ? tab : 'forecast'} />
        )}
      </div></header>
      <main>
        {(error || !summary) && <Sheet>
        {error && <p className="banner">Market data did not load ({error}). Reload the page. If it keeps failing, check the latest “Refresh data” run on GitHub.</p>}
        {!summary && !error && <p className="quiet">Loading market data…</p>}
        </Sheet>}
        {summary && <Freshness s={summary} />}
        {summary && page === 'market' && <Market s={summary} mine={mine} />}
        {summary && page === 'method' && <Method s={summary} />}
        {summary && page === 'mine' && <MinePage mine={mine} />}
        {summary && page === 'stock' && (row
          ? <StockShell key={row.symbol} s={summary} symbol={row.symbol} tab={tab} mine={mine} />
          : <Unknown symbol={decodeURIComponent(first).toUpperCase()} />)}
      </main>
      <footer>Model output for research, not financial advice. Quotes come from Yahoo Finance snapshots and may be hours old. Check live prices with your broker before trading.</footer>
    </>
  )
}

function Search({ s, tab }: { s: Summary; tab: string }) {
  const [q, setQ] = useState('')
  const find = (text: string) => {
    const t = text.trim().toLowerCase()
    return s.rows.find(r => r.symbol.toLowerCase() === t || `${r.symbol}, ${r.name}`.toLowerCase() === t)
  }
  const go = (symbol: string) => { location.hash = `#/${encodeURIComponent(symbol)}/${tab}` }
  return (
    <form className="pick find" role="search" onSubmit={e => {
      e.preventDefault()
      const t = q.trim(), hit = find(t) ?? (t.length > 2 ? s.rows.find(r => r.name.toLowerCase().includes(t.toLowerCase())) : undefined)
      if (t) go(hit?.symbol ?? t.toUpperCase())
    }}>
      <input type="search" list="stocks" aria-label="Search by ticker or company" placeholder="Search ticker or company" value={q}
        onChange={e => { setQ(e.target.value); if (e.target.value.includes(', ')) { const hit = find(e.target.value); if (hit) go(hit.symbol) } }} />
      <datalist id="stocks">{s.rows.map(r => <option key={r.symbol} value={`${r.symbol}, ${r.name}`} />)}</datalist>
      <button className="btn">Go</button>
    </form>
  )
}

function Unknown({ symbol }: { symbol: string }) {
  return (
    <>
    <Board><h1>{symbol} is not loaded yet</h1></Board>
    <Sheet><div className="stack prose">
      <p>You can add any US-listed stock or fund priced in dollars. It takes about 10 minutes and you only do it once.</p>
      <ol className="steps">
        <li><a href={ADD} target="_blank" rel="noopener noreferrer">Open the Add ticker form</a> on GitHub and sign in.</li>
        <li>Select “Run workflow”, enter <strong>{symbol}</strong>, and select the green button.</li>
        <li>Come back to this page and reload it.</li>
      </ol>
    </div></Sheet>
    </>
  )
}

function Freshness({ s }: { s: Summary }) {
  // Weekends and the Monday before the first refresh legitimately show Friday's data.
  const weekday = new Date().getUTCDay(), limit = weekday === 0 || weekday === 1 || weekday === 6 ? 90 : 30
  if (hoursSince(s.generated) < limit && !s.marketStale) return null
  return <Board><p className="banner">This data is from {stamp(s.generated)}. The scheduled refresh may have stopped or Yahoo may be unavailable. Treat every price here as out of date.</p></Board>
}

function StockShell({ s, symbol, tab, mine }: { s: Summary; symbol: string; tab: string; mine: Mine }) {
  const [horizon, setHorizon] = useStored('horizon', HORIZONS[0], HORIZONS)
  const [mom, setMom] = useStored<'on' | 'off'>('momentum', 'off', ['on', 'off'])
  const { loaded, error, busy, askExits } = useAnalysis(symbol, s.regime, mom === 'on', mine.settings)
  const row = s.rows.find(r => r.symbol === symbol)!, h = loaded?.result.horizons.find(x => x.id === horizon)
  const quoteLag = loaded ? hoursSince(loaded.data.chainAsOf) - hoursSince(loaded.data.asOf) : 0
  return (
    <>
      <Board>
      <div className="head">
        <div>
          <h1>{row.name}</h1>
          <p className="num"><strong>{symbol} {usd(row.price)}</strong>{row.change !== null && <span className={row.change >= 0 ? 'gain' : 'loss'}> {signedPct(row.change)} today</span>} <span className="quiet">as of {stamp(row.asOf)}</span> <span className="tag">{row.tag}</span></p>
        </div>
        <nav className="tabs" aria-label={`${symbol} views`}>
          {TABS.map(([id, label]) => <a key={id} href={`#/${symbol}/${id}`} aria-current={tab === id ? 'page' : undefined}>{label}</a>)}
        </nav>
      </div>
      <div className="controls">
        <div className="seg" role="group" aria-label="Holding period">
          {baseConfig.horizons.map(x => <button key={x.id} aria-pressed={horizon === x.id} onClick={() => setHorizon(x.id)}>{x.label}</button>)}
        </div>
        <label className="check"><input type="checkbox" checked={mom === 'on'} onChange={e => setMom(e.target.checked ? 'on' : 'off')} />Use momentum in the forecast</label>
        <span className="quiet small">Off by default because it did not predict returns in <a href="#/method">our backtest</a>.</span>
      </div>
      {!row.often && <p className="quiet small" style={{ marginBottom: 16 }}>{symbol} is updated once each afternoon. <a href={ADD}>Run the Add ticker form</a> with its symbol to refresh it four times a day.</p>}
      {!row.hasOptions && <p className="banner">Yahoo has no usable option quotes for {symbol} right now, so this page shows a price forecast from its own history only.</p>}
      {row.hasOptions && row.liquid < baseConfig.thinBelow && <p className="banner">{symbol} options trade thinly: only {row.liquid} contracts are liquid enough to use. Expect worse prices than shown, and trouble closing early.</p>}
      {row.status === 'stale' && <p className="banner">{symbol} missed its latest refresh, so everything here is based on prices from {stamp(row.asOf)}. Treat its trades as out of date.</p>}
      {loaded && quoteLag > 4 && <p className="banner">Option quotes are from {stamp(loaded.data.chainAsOf)}, when the market was last open. The stock price is newer.</p>}
      {error && <p className="banner">{symbol} could not be analyzed: {error}. Try reloading.</p>}
      {!loaded && busy && <p className="quiet" role="status">Running {baseConfig.paths.toLocaleString()} price paths for each holding period…</p>}
      </Board>
      {loaded && h && (
        <div style={{ opacity: busy ? 0.6 : 1 }} aria-busy={busy}>
          {tab === 'strategy' ? <Strategy l={loaded} h={h} onHorizon={setHorizon} mine={mine} askExits={askExits} />
            : tab === 'scenarios' ? <Scenarios key={h.id + mom} l={loaded} h={h} />
            : <Stock l={loaded} h={h} />}
        </div>
      )}
    </>
  )
}
