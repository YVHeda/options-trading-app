const PATHS = { up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7', right: 'M9 5l7 7-7 7', plus: 'M12 4v16M4 12h16', check: 'M4 13l5 5L20 6', alert: 'M12 4L2.5 20.5h19zM12 10v5M12 16.5v2' } as const
export type IconName = keyof typeof PATHS

/** Sized in em, with strokes as thick as the letters beside it (--stem in styles.css follows the text weight). */
export const Icon = ({ name, className = '' }: { name: IconName; className?: string }) => (
  <svg className={`icon ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

/** Two icons in one spot. The one leaving blurs as it fades, so the change reads as one movement. */
export const Swap = ({ on, a, b }: { on: boolean; a: IconName; b: IconName }) => (
  <span className="swap"><Icon name={a} className={on ? 'out' : ''} /><Icon name={b} className={on ? '' : 'out'} /></span>
)
