import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/options-trading-app/',
  plugins: [react()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 950 },
  test: { include: ['tests/**/*.test.ts'] },
})
