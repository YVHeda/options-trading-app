/** The profit shape of an iron condor, which is also a desk: the top is the profit, the legs and feet are the capped loss. Yellow because it is a trade. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 2 40 24" aria-hidden="true">
      <path className="logo-top" d="M8.5 2H31.5L33.25 9H6.75Z" />
      <path d="M6.25 11H11.25L7.5 26H0V22H3.5ZM33.75 11H28.75L32.5 26H40V22H36.5Z" />
    </svg>
  )
}
