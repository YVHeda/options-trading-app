import { useEffect, useMemo, useRef, useState } from 'react'
import config from '../../../config/model.json'
import type { Regime } from '../engine/regime.ts'
import type { ModelConfig, TickerData } from '../engine/types.ts'
import type { Result } from '../worker.ts'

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

export interface Loaded { data: TickerData; result: Result; cfg: ModelConfig }
export function useAnalysis(symbol: string, regime: Regime | undefined, useMomentum: boolean) {
  const [state, set] = useState<{ loaded?: Loaded; error?: string; busy: boolean }>({ busy: true })
  const worker = useRef<Worker | null>(null), seq = useRef(0)
  const cfg = useMemo(() => {
    const c = structuredClone(baseConfig)
    c.tilts.momentum.enabled = useMomentum
    return c
  }, [useMomentum])
  useEffect(() => {
    if (!regime) return
    let live = true
    const id = ++seq.current
    set(s => ({ busy: true, loaded: s.loaded?.data.symbol === symbol ? s.loaded : undefined }))
    getJson<TickerData>(`t/${symbol}.json`).then(data => {
      if (!live) return
      worker.current ??= new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
      const w = worker.current
      const done = (m: MessageEvent<{ id: number; result?: Result; error?: string }>) => {
        if (m.data.id !== id) return
        w.removeEventListener('message', done)
        if (live) set(m.data.result ? { busy: false, loaded: { data, result: m.data.result, cfg } } : { busy: false, error: m.data.error })
      }
      w.addEventListener('message', done)
      w.postMessage({ id, data, regime, cfg })
    }).catch(e => live && set({ busy: false, error: String(e.message ?? e) }))
    return () => { live = false }
  }, [symbol, regime, cfg])
  useEffect(() => () => { worker.current?.terminate(); worker.current = null }, [])
  return state
}
