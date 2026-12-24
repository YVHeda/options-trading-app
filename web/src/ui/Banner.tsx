import type { ReactNode } from 'react'
import { Icon } from './Icon.tsx'

/** A warning. The icon and strip mark it out, so it never needs the yellow that means a trade. */
export const Banner = ({ children }: { children: ReactNode }) => <div className="banner"><Icon name="alert" /><p>{children}</p></div>
