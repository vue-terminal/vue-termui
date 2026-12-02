import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// The app's own vite config, so pages compile exactly as in `pnpm dev`/`build`.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      name: 'playground',
      include: ['e2e/**/*.spec.ts'],
      environment: 'node',
    },
  }),
)
