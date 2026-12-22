import { BarChart, HeatmapChart, LineChart } from 'echarts/charts'
import { GridComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

echarts.use([BarChart, HeatmapChart, LineChart, GridComponent, MarkLineComponent, TooltipComponent, VisualMapComponent, SVGRenderer])

export type Colors = Record<'plane' | 'panel' | 'ink' | 'ink2' | 'line' | 'blue' | 'orange' | 'red' | 'neutral' | 'band1' | 'band2' | 'band3', string>
const NAMES: [keyof Colors, string][] = [
  ['plane', '--plane'], ['panel', '--panel'], ['ink', '--ink'], ['ink2', '--ink-2'], ['line', '--line'], ['blue', '--blue'], ['orange', '--orange'],
  ['red', '--red'], ['neutral', '--neutral'], ['band1', '--band-1'], ['band2', '--band-2'], ['band3', '--band-3'],
]
const readColors = (el: Element) => {
  const s = getComputedStyle(el)
  return Object.fromEntries(NAMES.map(([k, v]) => [k, s.getPropertyValue(v).trim()])) as Colors
}
/** Colors come from where the chart sits, so the same chart works on the board and on paper. */
function useColors(el: RefObject<HTMLElement | null>) {
  const [c, set] = useState(() => readColors(document.documentElement))
  useLayoutEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)'), f = () => set(readColors(el.current!))
    f()
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [el])
  return c
}

export interface TableData { head: string[]; rows: (string | number)[][] }
interface Props {
  build: (c: Colors) => EChartsOption; height?: number; label: string
  legend?: (c: Colors) => { color: string; name: string; line?: boolean }[]
  table?: TableData; children?: ReactNode
}

/** An accessible chart: theme-aware, resizes with its panel, and always offers its numbers as a table. */
export function Chart({ build, height = 280, label, legend, table, children }: Props) {
  const el = useRef<HTMLDivElement>(null), chart = useRef<echarts.ECharts | null>(null), c = useColors(el)
  useEffect(() => {
    const e = echarts.init(el.current!, null, { renderer: 'svg' }), ro = new ResizeObserver(() => e.resize())
    chart.current = e
    ro.observe(el.current!)
    return () => { ro.disconnect(); e.dispose() }
  }, [])
  useEffect(() => {
    const font = { fontFamily: 'Archivo Variable, system-ui, sans-serif' }
    chart.current?.setOption({
      animation: false, textStyle: font,
      ...build(c),
    }, true)
  }, [build, c])
  return (
    <figure>
      <div ref={el} className="chart" style={{ height }} role="img" aria-label={label} />
      {legend && <div className="legend">{legend(c).map(l => <span key={l.name}><i className={l.line ? 'ln' : ''} style={{ background: l.color }} />{l.name}</span>)}</div>}
      {children}
      {table && (
        <details>
          <summary>Show the numbers</summary>
          <div className="scroll"><table><thead><tr>{table.head.map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((x, j) => <td key={j}>{x}</td>)}</tr>)}</tbody></table></div>
        </details>
      )}
    </figure>
  )
}

/** Shared axis and tooltip styling. */
export const axis = (c: Colors) => ({
  axisLabel: { color: c.ink2, fontSize: 12, hideOverlap: true }, axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false },
  splitLine: { lineStyle: { color: c.line } }, nameTextStyle: { color: c.ink2, fontSize: 12 },
})
export const tip = (c: Colors) => ({
  backgroundColor: c.panel, borderColor: c.line, textStyle: { color: c.ink, fontSize: 13 }, confine: true,
  axisPointer: { lineStyle: { color: c.ink2, type: 'solid' as const } },
})
