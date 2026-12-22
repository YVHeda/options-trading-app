import { useEffect, useRef, useState } from 'react'
import { usd, strike as k } from './format.ts'

interface Props { spot: number; range: [number, number]; strikes: { strike: number; qty: number; right: string }[]; breakevens: number[]; prices: number[]; profit: number[] }

/** One price line showing where the trade makes money against where the model expects the stock. */
export function Ruler({ spot, range, strikes, breakevens, prices, profit }: Props) {
  // Drawn at the real pixel width so labels stay readable on a phone.
  const ref = useRef<SVGSVGElement>(null), [W, setW] = useState(900)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])
  const lo = prices[0], hi = prices[prices.length - 1]
  const x = (p: number) => 20 + (W - 40) * Math.min(1, Math.max(0, (p - lo) / (hi - lo)))
  const zones: { a: number; b: number }[] = []
  profit.forEach((v, i) => {
    if (v <= 0) return
    const a = prices[Math.max(0, i - 1)], prev = zones.at(-1)
    if (prev && a <= prev.b + 1e-9) prev.b = prices[i]
    else zones.push({ a: i ? prices[i] : lo, b: prices[i] })
  })
  const seen = new Map<number, string[]>()
  for (const s of strikes) seen.set(s.strike, [...(seen.get(s.strike) ?? []), `${s.qty > 0 ? 'Buy' : 'Sell'} ${s.right}`])
  // Stagger labels that would collide.
  let lastX = -999, row = 0
  const marks = [...seen].sort((a, b) => a[0] - b[0]).map(([s, t]) => {
    const px = x(s)
    row = px - lastX < 130 ? (row + 1) % 3 : 0
    lastX = px
    return { s, text: `${t.join(' + ')} ${k(s)}`, px, row }
  })
  const anchor = (px: number) => (px < 80 ? 'start' : px > W - 80 ? 'end' : 'middle')
  const zoneText = zones.map(z => `${usd(z.a)} to ${usd(z.b)}`).join(' and ') || 'nowhere in this range'
  return (
    <svg ref={ref} className="ruler" height={150} viewBox={`0 0 ${W} 150`} role="img" aria-label={`At the planned exit the trade profits from ${zoneText}. Stock now ${usd(spot)}. 80% forecast range ${usd(range[0])} to ${usd(range[1])}. Breakeven at expiry ${breakevens.map(b => usd(b)).join(', ')}.`}>
      {marks.map(m => (
        <g key={m.s}>
          <line x1={m.px} x2={m.px} y1={18 + m.row * 16} y2={78} stroke="var(--orange)" strokeWidth="2" />
          <text x={m.px} y={13 + m.row * 16} textAnchor={anchor(m.px)} className="strong">{m.text}</text>
        </g>
      ))}
      <rect x={20} y={72} width={W - 40} height={12} rx={3} fill="var(--neutral)" />
      {zones.map((z, i) => <rect key={i} x={x(z.a)} y={72} width={Math.max(2, x(z.b) - x(z.a))} height={12} rx={3} fill="var(--orange)" />)}
      <rect x={x(range[0])} y={92} width={x(range[1]) - x(range[0])} height={6} rx={3} fill="var(--blue)" />
      <circle cx={x(spot)} cy={78} r={8} fill="var(--ink)" stroke="var(--panel)" strokeWidth="2" />
      <text x={x(range[0])} y={117} textAnchor={anchor(x(range[0]))}>{usd(range[0], 0)}</text>
      <text x={x(range[1])} y={117} textAnchor={anchor(x(range[1]))}>{usd(range[1], 0)}</text>
      <text x={x(spot)} y={136} textAnchor={anchor(x(spot))} className="strong">Now {usd(spot, 0)}</text>
    </svg>
  )
}
