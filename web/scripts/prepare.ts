/**
 * Runs after the collector: market summary, forecast log and track record.
 * Usage: node scripts/prepare.ts [--history DIR] [--log]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyze, forecast } from '../src/engine/forecast.ts'
import { atmVol } from '../src/engine/ivSurface.ts'
import { addDays, mean } from '../src/engine/math.ts'
import { rank } from '../src/engine/ranking.ts'
import { assessRegime } from '../src/engine/regime.ts'
import { closePick, scoreForecasts, summarizePicks, type ClosedPick, type LogLine, type OpenPick } from '../src/engine/track.ts'
import type { MarketData, ModelConfig, TickerData } from '../src/engine/types.ts'
import type { Summary, SummaryRow } from '../src/engine/summary.ts'
import { tagOf } from '../src/engine/tags.ts'
import { toLegs } from '../src/engine/pricing.ts'

const args = process.argv.slice(2), root = fileURLToPath(new URL('../..', import.meta.url))
const data = join(root, 'web/public/data'), read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const hist = args.includes('--history') ? args[args.indexOf('--history') + 1] : null
const cfg: ModelConfig = read(join(root, 'config/model.json'))
const market: MarketData = read(join(data, 'market.json')), status = read(join(data, 'status.json'))
const all: TickerData[] = readdirSync(join(data, 't')).map(f => read(join(data, 't', f)))
// Market readings and the forecast log use the often-refreshed list, whose prices are all from the same run.
const core = new Set<string>(read(join(root, 'config/universe.json')).tickers)
const regime = assessRegime(market, all.filter(d => core.has(d.symbol))), today = status.generated.slice(0, 10)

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
  const a = analyze(d, regime, cfg), live = d.asOf.slice(0, 10) === today && d.chainAsOf.slice(0, 10) === today
  const iv30 = a.surface.smiles.length ? atmVol(a.surface, 30) : null
  const past = log.filter(l => l.symbol === d.symbol && l.iv30).map(l => l.iv30!)
  const line: LogLine = { date: today, symbol: d.symbol, price: d.price, iv30, putCall: d.putCall.volume, forecasts: {} }
  let row: SummaryRow | null = null
  for (const h of cfg.horizons) {
    const f = forecast(d, a, regime, cfg, h.days), r = (x: number) => +(x / d.price).toFixed(5)
    line.forecasts[h.days] = { median: r(f.median), r50: [r(f.range50[0]), r(f.range50[1])], r80: [r(f.range80[0]), r(f.range80[1])] }
    if (h !== cfg.horizons[0]) continue
    const ranking = rank(d, a.surface, f, cfg), best = ranking.qualified[0]
    const top = (g: 'directional' | 'volatility') => {
      const e = ranking.qualified.find(x => x.group === g)
      return e ? { kind: e.kind, returnOnRisk: +e.returnOnRisk.toFixed(4), probProfit: +e.probProfit.toFixed(3), maxLoss: Math.round(e.maxLoss) } : null
    }
    row = {
      symbol: d.symbol, name: d.name, sector: d.sector, price: d.price, asOf: d.asOf, status: status.tickers[d.symbol] ?? 'stale',
      change: d.prevClose ? d.price / d.prevClose - 1 : null, momentum: a.momentum.score, overreaction: a.over.flagged,
      marginOfSafety: a.graham.applicable ? a.graham.marginOfSafety : null, news: a.news, iv30,
      ivRank: iv30 !== null && past.length >= 60 ? mean(past.map(x => (x < iv30 ? 1 : 0))) : null,
      volGap: f.vol.implied / f.vol.realized - 1, range80: f.range80, median: f.median, nextEarnings: d.catalysts.nextEarnings,
      tag: tagOf(d, a.hist.long, cfg.evergreen), liquid: ranking.liquid, hasOptions: a.surface.smiles.length > 0,
      picks: { directional: top('directional'), volatility: top('volatility') },
    }
    if (best && live && args.includes('--log') && !open.some(p => p.symbol === d.symbol)) {
      open.push({ symbol: d.symbol, opened: today, exit: addDays(today, h.days), kind: best.kind, legs: toLegs(best.legs), entry: best.entry, maxLoss: best.maxLoss, expected: best.returnOnRisk, group: best.group })
    }
  }
  rows.push(row!)
  if (live && core.has(d.symbol)) fresh.push(line)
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
  sentiment: all.some(d => d.sentimentSource === 'finbert'),
  track: { since: log[0]?.date ?? null, forecasts: scoreForecasts(log, all, cfg.horizons.map(h => h.days)), picks: summarizePicks(open, closed), recent: closed.slice(-20).reverse() },
}
writeFileSync(join(data, 'summary.json'), JSON.stringify(summary))
console.log(`summary: ${rows.length} tickers, ${rows.filter(r => r.picks.directional || r.picks.volatility).length} with a trade, regime ${regime.score.toFixed(2)}, log ${log.length} lines, open ${open.length}, closed ${closed.length}`)
