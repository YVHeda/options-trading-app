export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
export const mean = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0 }
export const stdev = (a: ArrayLike<number>) => {
  if (a.length < 2) return 0
  const m = mean(a); let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2
  return Math.sqrt(s / (a.length - 1))
}
export const median = (a: number[]) => {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
/** Quantile of an already sorted array. */
export const quantile = (s: ArrayLike<number>, p: number) => {
  const i = clamp(p, 0, 1) * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}
/** Piecewise-linear lookup in [[x, y], ...] with flat ends. */
export function interp(table: number[][], x: number): number {
  if (x <= table[0][0]) return table[0][1]
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1], [x1, y1] = table[i]
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    }
  }
  return table[table.length - 1][1]
}
export const logReturns = (c: number[]) => { const r: number[] = []; for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1])); return r }
export function correlation(a: number[], b: number[]): number {
  const ma = mean(a), mb = mean(b); let ab = 0, aa = 0, bb = 0
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2 }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0
}
export const DAY = 86400000
/** Whole calendar days from an ISO date or timestamp to an ISO date. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY)
export const addDays = (from: string, n: number) => new Date(Date.parse(from.slice(0, 10)) + n * DAY).toISOString().slice(0, 10)

/** Seeded uniform generator (mulberry32), so results are repeatable. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function normals(uniform: () => number) {
  let spare: number | null = null
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s }
    const r = Math.sqrt(-2 * Math.log(1 - uniform())), t = 2 * Math.PI * uniform()
    spare = r * Math.sin(t)
    return r * Math.cos(t)
  }
}
