/**
 * Runs after the collector: market summary, forecast log and track record.
 * Usage: node scripts/prepare.ts [--data DIR] [--history DIR] [--log]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { atmVol } from '../src/engine/ivSurface.ts'
import { mean } from '../src/engine/math.ts'
import { rank } from '../src/engine/ranking.ts'
import { assessRegime } from '../src/engine/regime.ts'
import { closePick, newPicks, scoreForecasts, summarizeKinds, type ClosedPick, type LogLine, type OpenPick } from '../src/engine/track.ts'
import type { MarketData, ModelConfig, TickerData } from '../src/engine/types.ts'
import { statusOf, type Screen, type Summary, type SummaryRow } from '../src/engine/summary.ts'
import { tagOf } from '../src/engine/tags.ts'

const args = process.argv.slice(2), root = fileURLToPath(new URL('../..', import.meta.url))
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const data = option('--data') ?? join(root, 'web/public/data'), read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const hist = option('--history')
const cfg: ModelConfig = read(join(root, 'config/model.json'))
const market: MarketData = read(join(data, 'market.json')), status = read(join(data, 'status.json'))
const all: TickerData[] = readdirSync(join(data, 't')).map(f => read(join(data, 't', f)))
// Stocks off the list are here only so paper trades still open in them can be priced and closed.
const { screened, funds, added } = read(join(root, 'config/universe.json')), listed = new Set<string>([...screened, ...funds, ...added])
const screening = read(join(root, 'research/screen.json')), dropped: Screen['dropped'] = {}
for (const c of Object.values(screening.companies) as { failed: keyof Screen['dropped'] | null }[]) if (c.failed) dropped[c.failed] = (dropped[c.failed] ?? 0) + 1
const regime = assessRegime(market, all.filter(d => listed.has(d.symbol))), today = status.generated.slice(0, 10)

const load = <T>(name: string): T[] => {
  const p = hist && join(hist, name)
  if (!p || !existsSync(p)) return []
  const text = readFileSync(p, 'utf8').trim()
  return !text ? [] : name.endsWith('l') ? text.split('\n').map(l => JSON.parse(l)) : JSON.parse(text)
}
const log = load<LogLine>('log.jsonl')
let open = load<OpenPick>('open.json')
const closed = load<ClosedPick>('closed.json')

const fresh: LogLine[] = [], rows: SummaryRow[] = []
for (const d of all) {
  if (!listed.has(d.symbol)) continue
  const a = analyze(d, regime, cfg), live = d.asOf.slice(0, 10) === today && d.chainAsOf.slice(0, 10) === today
  const iv30 = a.surface.smiles.length ? atmVol(a.surface, 30) : null
  const past = log.filter(l => l.symbol === d.symbol && l.iv30).map(l => l.iv30!)
  const line: LogLine = { date: today, symbol: d.symbol, price: d.price, iv30, putCall: d.putCall.volume, forecasts: {} }
  let row: SummaryRow | null = null
  for (const h of cfg.horizons) {
    const f = forecast(d, a, regime, cfg, h.days), r = (x: number) => +(x / d.price).toFixed(5)
    line.forecasts[h.days] = { median: r(f.median), r50: [r(f.range50[0]), r(f.range50[1])], r80: [r(f.range80[0]), r(f.range80[1])] }
    if (h !== cfg.horizons[0]) continue
    const ranking = rank(d, a.surface, f, cfg)
    const top = (g: 'directional' | 'volatility') => {
      const e = ranking.qualified.find(x => x.group === g)
      return e ? { kind: e.kind, returnOnRisk: +e.returnOnRisk.toFixed(4), probProfit: +e.probProfit.toFixed(3), maxLoss: Math.round(e.maxLoss) } : null
    }
    row = {
      symbol: d.symbol, name: d.name, sector: d.sector, price: d.price, asOf: d.asOf, status: statusOf(status.tickers[d.symbol], d.asOf, market.series.spy.dates), putCall: d.putCall.volume,
      change: d.prevClose ? d.price / d.prevClose - 1 : null, momentum: a.momentum.score, overreaction: a.over.flagged,
      marginOfSafety: a.graham.applicable ? a.graham.marginOfSafety : null, news: a.news, iv30,
      ivRank: iv30 !== null && past.length >= 60 ? mean(past.map(x => (x < iv30 ? 1 : 0))) : null,
      volGap: f.vol.implied / f.vol.realized - 1, range80: f.range80, median: f.median, nextEarnings: d.catalysts.nextEarnings,
      tag: tagOf(d, a.hist.long, cfg.evergreen), liquid: ranking.liquid, hasOptions: a.surface.smiles.length > 0,
      picks: { directional: top('directional'), volatility: top('volatility') },
    }
    if (live && args.includes('--log')) open.push(...newPicks(d.symbol, ranking.qualified, open, today, h.days))
  }
  rows.push(row!)
  if (live) fresh.push(line)
}

open = open.filter(p => {
  const d = all.find(x => x.symbol === p.symbol)
  const done = p.exit <= today && d ? closePick(p, d, today, cfg.costs) : null
  if (done) closed.push(done)
  return !done
})
if (args.includes('--log') && hist && !log.some(l => l.date === today)) log.push(...fresh)
if (hist) {
  mkdirSync(hist, { recursive: true })
  writeFileSync(join(hist, 'log.jsonl'), log.map(l => JSON.stringify(l)).join('\n') + (log.length ? '\n' : ''))
  writeFileSync(join(hist, 'open.json'), JSON.stringify(open, null, 1) + '\n')
  writeFileSync(join(hist, 'closed.json'), JSON.stringify(closed, null, 1) + '\n')
}
const summary: Summary = {
  generated: status.generated, marketAsOf: market.asOf, marketStale: market.stale, regime, rows,
  screen: { asOf: screening.asOf, rules: screening.rules, screened: Object.keys(screening.companies).length, selected: screening.selected.length, dropped },
  sentiment: all.some(d => d.sentimentSource === 'finbert'),
  track: { since: log[0]?.date ?? null, forecasts: scoreForecasts(log, all, cfg.horizons.map(h => h.days)), kinds: summarizeKinds(open, closed), recent: closed.slice(-20).reverse() },
}
writeFileSync(join(data, 'summary.json'), JSON.stringify(summary))
console.log(`summary: ${rows.length} tickers, ${rows.filter(r => r.picks.directional || r.picks.volatility).length} with a trade, regime ${regime.score.toFixed(2)}, log ${log.length} lines, open ${open.length}, closed ${closed.length}`)
