import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    resolve: {
      alias: [
        {
          find: /^@chaeyn\/maru-openclaw-bridge$/,
          replacement: resolve(__dirname, '../../packages/openclaw-bridge/src/node.ts'),
        },
      ],
    },
  },
  preload: {},
  renderer: {
    plugins: [react()],
  },
})
