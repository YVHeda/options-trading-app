import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import config from '../../../config/model.json'
import type { ExitTest } from '../engine/exits.ts'
import type { Limits } from '../engine/ranking.ts'
import type { Regime } from '../engine/regime.ts'
import { LEVELS, type Level } from '../engine/strategies.ts'
import type { OpenPick } from '../engine/track.ts'
import type { ModelConfig, TickerData } from '../engine/types.ts'
import type { Reply, Result } from '../worker.ts'

export const baseConfig = config as unknown as ModelConfig
const base = import.meta.env.BASE_URL + 'data/'

export async function getJson<T>(path: string): Promise<T> {
  // Snapshots change several times a day at the same address, so always revalidate.
  const r = await fetch(base + path, { cache: 'no-cache' })
  if (!r.ok) throw new Error(`${path} returned ${r.status}`)
  return r.json()
}

export function useStored<T extends string>(key: string, initial: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => {
    try { const s = localStorage.getItem(key) as T; return allowed.includes(s) ? s : initial } catch { return initial }
  })
  return [v, x => { set(x); try { localStorage.setItem(key, x) } catch { /* storage may be blocked */ } }]
}

export interface Settings { maxTrade: number | null; maxTotal: number | null; levels: Level[]; commission: number }
export type MyTrade = OpenPick & { id: string }
const ALL = Object.keys(LEVELS) as Level[]
const DEFAULTS: Settings = { maxTrade: null, maxTotal: null, levels: ALL, commission: baseConfig.costs.commissionPerContract }
const amount = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null)

/** Personal numbers stay in this browser. Nothing here is ever sent anywhere. */
function readSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem('settings') ?? '{}')
    return {
      maxTrade: amount(s.maxTrade), maxTotal: amount(s.maxTotal),
      levels: Array.isArray(s.levels) ? ALL.filter(l => s.levels.includes(l)) : ALL,
      commission: typeof s.commission === 'number' && s.commission >= 0 ? s.commission : DEFAULTS.commission,
    }
  } catch { return DEFAULTS }
}
function readTrades(): MyTrade[] {
  try {
    const t = JSON.parse(localStorage.getItem('trades') ?? '[]')
    return Array.isArray(t) ? t.filter(x => x?.id && x.symbol && Array.isArray(x.legs) && Number.isFinite(x.maxLoss)) : []
  } catch { return [] }
}
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage may be blocked */ } }

export interface Mine { settings: Settings; setSettings: (s: Settings) => void; trades: MyTrade[]; setTrades: (t: MyTrade[]) => void; atRisk: number }
export function useMine(): Mine {
  const [settings, a] = useState(readSettings), [trades, b] = useState(readTrades)
  return {
    settings, trades, atRisk: trades.reduce((s, t) => s + t.maxLoss, 0),
    setSettings: s => { a(s); save('settings', s) }, setTrades: t => { b(t); save('trades', t) },
  }
}

export interface Loaded { data: TickerData; result: Result; cfg: ModelConfig }
export function useAnalysis(symbol: string, regime: Regime | undefined, useMomentum: boolean, settings: Settings) {
  const [state, set] = useState<{ loaded?: Loaded; error?: string; busy: boolean }>({ busy: true })
  const worker = useRef<Worker | null>(null), seq = useRef(0)
  const cfg = useMemo(() => {
    const c = structuredClone(baseConfig)
    c.tilts.momentum.enabled = useMomentum
    c.costs.commissionPerContract = settings.commission
    return c
  }, [useMomentum, settings.commission])
  const limits = useMemo((): Limits => ({ maxLoss: settings.maxTrade, levels: settings.levels }), [settings.maxTrade, settings.levels])
  useEffect(() => {
    if (!regime) return
    let live = true
    const id = ++seq.current
    set(s => ({ busy: true, loaded: s.loaded?.data.symbol === symbol ? s.loaded : undefined }))
    getJson<TickerData>(`t/${symbol}.json`).then(data => {
      if (!live) return
      worker.current ??= new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
      const w = worker.current
      const done = (m: MessageEvent<Reply>) => {
        if (m.data.id !== id) return
        w.removeEventListener('message', done)
        if (live) set(m.data.result ? { busy: false, loaded: { data, result: m.data.result, cfg } } : { busy: false, error: m.data.error })
      }
      w.addEventListener('message', done)
      w.postMessage({ id, data, regime, cfg, limits })
    }).catch(e => live && set({ busy: false, error: String(e.message ?? e) }))
    return () => { live = false }
  }, [symbol, regime, cfg, limits])
  useEffect(() => () => { worker.current?.terminate(); worker.current = null }, [])
  /** Tests exit rules for one trade in the background. Returns a cleanup function. */
  const askExits = useCallback((horizon: string, index: number, done: (t: ExitTest) => void) => {
    const w = worker.current, id = ++seq.current
    if (!w) return () => {}
    const got = (m: MessageEvent<Reply>) => { if (m.data.id === id && m.data.exits) { w.removeEventListener('message', got); done(m.data.exits) } }
    w.addEventListener('message', got)
    w.postMessage({ id, exits: { horizon, index } })
    return () => w.removeEventListener('message', got)
  }, [])
  return { ...state, askExits }
}
