import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/** The published page may only load its own files, so injected code could neither run nor send anything out. Off in development, where Vite needs inline scripts. */
const CSP = ["default-src 'none'", "script-src 'self'", "worker-src 'self'", "connect-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self' data:", "base-uri 'none'", "form-action 'none'"].join('; ')
const csp = {
  name: 'csp', apply: 'build' as const,
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' as const }],
}

export default defineConfig({
  base: '/options-trading-app/',
  plugins: [react(), csp],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 950 },
  test: { include: ['tests/**/*.test.ts'] },
})
