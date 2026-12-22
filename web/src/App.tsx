import { useEffect, useState } from 'react'
import type { Summary } from './engine/summary.ts'
import { Market } from './pages/Market.tsx'
import { Method } from './pages/Method.tsx'
import { Scenarios } from './pages/Scenarios.tsx'
import { Stock } from './pages/Stock.tsx'
import { Strategy } from './pages/Strategy.tsx'
import { hoursSince, signedPct, stamp, usd } from './ui/format.ts'
import { baseConfig, getJson, useAnalysis, useStored } from './ui/state.ts'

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
  const [summary, setSummary] = useState<Summary>(), [error, setError] = useState('')
  useEffect(() => { getJson<Summary>('summary.json').then(setSummary, e => setError(e.message)) }, [])
  const row = summary?.rows.find(r => r.symbol === first)
  const page = first === 'method' ? 'method' : first && first !== 'market' ? 'stock' : 'market'
  useEffect(() => { document.title = row ? `${row.symbol} ${tab} | Options Desk` : 'Options Desk' }, [row, tab])

  return (
    <>
      <header className="top"><div className="top-in">
        <a className="brand" href="#/market">Options Desk</a>
        <nav aria-label="Main">
          <a href="#/market" aria-current={page === 'market' ? 'page' : undefined}>Market</a>
          <a href="#/method" aria-current={page === 'method' ? 'page' : undefined}>Method and record</a>
        </nav>
        {summary && (
          <div className="pick">
            <label htmlFor="stock" className="quiet">Stock</label>
            <select id="stock" value={row?.symbol ?? ''} onChange={e => { location.hash = `#/${e.target.value}/${page === 'stock' ? tab : 'forecast'}` }}>
              <option value="" disabled>Choose a stock</option>
              {summary.rows.map(r => <option key={r.symbol} value={r.symbol}>{r.symbol}, {r.name}</option>)}
            </select>
          </div>
        )}
      </div></header>
      <main>
        {error && <p className="banner">Market data did not load ({error}). Reload the page. If it keeps failing, check the latest “Refresh data” run on GitHub.</p>}
        {!summary && !error && <p className="quiet">Loading market data…</p>}
        {summary && <Freshness s={summary} />}
        {summary && page === 'market' && <Market s={summary} />}
        {summary && page === 'method' && <Method s={summary} />}
        {summary && page === 'stock' && (row
          ? <StockShell key={row.symbol} s={summary} symbol={row.symbol} tab={tab} />
          : <p>{first} is not in the tracked list. Choose a stock above, or <a href="#/market">add it from the Market page</a>.</p>)}
      </main>
      <footer>Model output for research, not financial advice. Quotes come from Yahoo Finance snapshots and may be hours old. Check live prices with your broker before trading.</footer>
    </>
  )
}

function Freshness({ s }: { s: Summary }) {
  // Weekends and the Monday before the first refresh legitimately show Friday's data.
  const weekday = new Date().getUTCDay(), limit = weekday === 0 || weekday === 1 || weekday === 6 ? 90 : 30
  if (hoursSince(s.generated) < limit && !s.marketStale) return null
  return <p className="banner">This data is from {stamp(s.generated)}. The scheduled refresh may have stopped or Yahoo may be unavailable. Treat every price here as out of date.</p>
}

function StockShell({ s, symbol, tab }: { s: Summary; symbol: string; tab: string }) {
  const [horizon, setHorizon] = useStored('horizon', HORIZONS[0], HORIZONS)
  const [mom, setMom] = useStored<'on' | 'off'>('momentum', 'off', ['on', 'off'])
  const { loaded, error, busy } = useAnalysis(symbol, s.regime, mom === 'on')
  const row = s.rows.find(r => r.symbol === symbol)!, h = loaded?.result.horizons.find(x => x.id === horizon)
  const quoteLag = loaded ? hoursSince(loaded.data.chainAsOf) - hoursSince(loaded.data.asOf) : 0
  return (
    <>
      <div className="head">
        <div>
          <h1>{row.name}</h1>
          <p className="num"><strong>{symbol} {usd(row.price)}</strong>{row.change !== null && <span className={row.change >= 0 ? 'gain' : 'loss'}> {signedPct(row.change)} today</span>} <span className="quiet">as of {stamp(row.asOf)}</span></p>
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
      {row.status !== 'fresh' && <p className="banner">Yahoo did not return {symbol} in the last refresh, so this page shows older data.</p>}
      {loaded && quoteLag > 4 && <p className="banner">Option quotes are from {stamp(loaded.data.chainAsOf)}, when the market was last open. The stock price is newer.</p>}
      {error && <p className="banner">{symbol} could not be analyzed: {error}. Try reloading.</p>}
      {!loaded && busy && <p className="quiet" role="status">Running {baseConfig.paths.toLocaleString()} price paths for each holding period…</p>}
      {loaded && h && (
        <div style={{ opacity: busy ? 0.6 : 1 }} aria-busy={busy}>
          {tab === 'strategy' ? <Strategy l={loaded} h={h} onHorizon={setHorizon} />
            : tab === 'scenarios' ? <Scenarios key={h.id + mom} l={loaded} h={h} />
            : <Stock l={loaded} h={h} />}
        </div>
      )}
    </>
  )
}
