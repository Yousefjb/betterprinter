import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: {
      // Bundled as text, because it runs inside web pages and not in the app.
      externalizeDeps: { exclude: ['@mozilla/readability'] },
      rollupOptions: {
        input: { index: resolve('src/main/index.ts'), engine: resolve('src/engine/host.ts') }
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
        // Sandboxed windows can only load CommonJS preload files.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: { root: 'src/renderer', build: { rollupOptions: { input: resolve('src/renderer/index.html') } }, plugins: [react()] }
})
