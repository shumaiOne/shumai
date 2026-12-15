import { defineConfig } from 'vitest/config'

// The media library has no database or application setup.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } })
