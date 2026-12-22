/** Walk-forward check of the price forecast. Uses only information available on each date. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { addDays, daysBetween, interp, mean, quantile, stdev } from '../src/engine/math.ts'
import { simulate } from '../src/engine/monteCarlo.ts'
import { momentum, overreaction, realizedForecast, volHistory } from '../src/engine/signals.ts'
import type { ModelConfig, TickerData } from '../src/engine/types.ts'

const root = new URL('../..', import.meta.url), dir = new URL('web/public/data/t/', root)
const cfg: ModelConfig = JSON.parse(readFileSync(new URL('config/model.json', root), 'utf8'))
const all: TickerData[] = readdirSync(dir).map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
const RATE = 0.025 // rough average short rate over the sample

function run(days: number, step: number) {
  const rows: { date: string; z: number; tilt: number; raw: number; u: number; flagged: boolean }[] = []
  for (const d of all) {
    // Count back from the end so every stock is tested on the same dates.
    for (let i = d.closes.length - 1 - step; i >= 756; i -= step) {
      const closes = d.closes.slice(0, i + 1), dates = d.dates.slice(0, i + 1), today = dates[i]
      const j = d.dates.findIndex((x, k) => k > i && x >= addDays(today, days))
      if (j < 0) continue
      const known = d.catalysts.pastEarnings.filter(e => e < today), h = volHistory(closes, dates, known)
      const next = d.catalysts.pastEarnings.find(e => e >= today && daysBetween(today, e) < days)
      const vol = realizedForecast(h, days), move = next && h.earningsMove ? h.earningsMove : 0
      const sigma = Math.sqrt(vol ** 2 * days / 365 + move ** 2)
      const over = overreaction(closes, dates, known, cfg.overreaction), raw = momentum(closes).score
      const flagged = over.flagged && Math.sign(over.z) === Math.sign(raw)
      const m = raw * (flagged ? 1 - cfg.overreaction.shrink : 1)
      const tilt = cfg.tilts.momentum.cap * interp(cfg.tilts.momentum.weightByDays, days) * m
      const jv = h.jumpsPerYear * (h.jumpMean ** 2 + h.jumpSd ** 2), keep = jv > 0.5 * vol ** 2 ? 0.5 * vol ** 2 / jv : 1
      const s = simulate({
        spot: 1, days, drift: RATE * days / 365, vol: Math.sqrt(vol ** 2 - jv * keep), jumpsPerYear: h.jumpsPerYear * keep,
        jumpMean: h.jumpMean, jumpSd: h.jumpSd, event: move ? { day: daysBetween(today, next!), sd: move } : null, paths: 1000, seed: i,
      }).terminal
      const got = d.closes[j] / d.closes[i]
      let below = 0
      while (below < s.length && s[below] < got) below++
      rows.push({ date: today, z: (Math.log(got) - Math.log(quantile(s, 0.5))) / sigma, tilt, raw, u: below / s.length, flagged })
    }
  }
  const dates = [...new Set(rows.map(r => r.date))].sort()
  const byDate = dates.map(d => rows.filter(r => r.date === d)).filter(r => r.length >= 20)
  // Stocks move together, so each date counts as one observation.
  const tstat = (x: number[]) => mean(x) / (stdev(x) / Math.sqrt(x.length))
  const gain = byDate.map(g => mean(g.map(r => (r.z ** 2 - (r.z - r.tilt) ** 2) / 2)))
  const relative = byDate.map(g => {
    const a = mean(g.map(r => r.raw)), b = mean(g.map(r => r.z))
    return mean(g.map(r => (r.raw - a) * (r.z - b))) / (stdev(g.map(r => r.raw)) * stdev(g.map(r => r.z)))
  })
  const inside = (p: number) => mean(rows.map(r => (Math.abs(r.u - 0.5) <= p / 2 ? 1 : 0)))
  const slope = rows.reduce((a, r) => a + r.raw * r.z, 0) / rows.reduce((a, r) => a + r.raw ** 2, 0)
  const fl = rows.filter(r => r.flagged)
  return {
    days, forecasts: rows.length, dates: byDate.length, from: dates[0], to: dates.at(-1),
    coverage: { 50: inside(0.5), 80: inside(0.8), 95: inside(0.95) }, spread: stdev(rows.map(r => r.z)), averageZ: mean(rows.map(r => r.z)),
    momentum: {
      gain: mean(gain), gainT: tstat(gain), rankCorrelation: mean(relative), rankCorrelationT: tstat(relative), fittedCap: slope,
    },
    overreaction: { count: fl.length, meanZInMoveDirection: fl.length ? mean(fl.map(r => Math.sign(r.raw) * r.z)) : null },
  }
}

const out = { run: new Date().toISOString().slice(0, 10), stocks: all.length, results: [run(21, 15), run(91, 63)] }
writeFileSync(new URL('config/backtest.json', root), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 1))
