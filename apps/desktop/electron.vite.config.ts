import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

function buildCommit(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: __dirname, encoding: 'utf8' }).trim()
  try {
    const commit = process.env['GITHUB_SHA']?.slice(0, 12) ?? git('rev-parse', '--short=12', 'HEAD')
    return git('status', '--porcelain', '--untracked-files=no') === '' ? commit : `${commit}-dirty`
  } catch {
    return 'unknown'
  }
}

export default defineConfig({
  main: {
    define: { __MARU_BUILD__: JSON.stringify(buildCommit()) },
    resolve: {
      alias: [
        {
          find: /^@chaeyn\/maru-jobs$/,
          replacement: resolve(__dirname, '../../packages/maru-jobs/src/index.ts'),
        },
        {
          find: /^@chaeyn\/maru-protocol$/,
          replacement: resolve(__dirname, '../../packages/protocol/src/index.ts'),
        },
        {
          find: /^@chaeyn\/maru-sign-in$/,
          replacement: resolve(__dirname, '../../packages/sign-in/src/index.ts'),
        },
        {
          find: /^@chaeyn\/maru-runner\/model$/,
          replacement: resolve(__dirname, '../../packages/runner/src/model.ts'),
        },
        {
          find: /^@chaeyn\/maru-runner$/,
          replacement: resolve(__dirname, '../../packages/runner/src/index.ts'),
        },
      ],
    },
  },
  preload: {
    build: {
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          artifactPrompt: resolve(__dirname, 'src/preload/artifactPrompt.ts'),
        },
      },
    },
    resolve: {
      alias: [
        {
          find: /^@chaeyn\/maru-runner\/model$/,
          replacement: resolve(__dirname, '../../packages/runner/src/model.ts'),
        },
      ],
    },
  },
  renderer: {
    build: { minify: true },
    plugins: [react()],
    resolve: {
      alias: [
        {
          find: /^@chaeyn\/maru-protocol$/,
          replacement: resolve(__dirname, '../../packages/protocol/src/index.ts'),
        },
        {
          find: /^@chaeyn\/maru-jobs$/,
          replacement: resolve(__dirname, '../../packages/maru-jobs/src/index.ts'),
        },
        {
          find: /^@chaeyn\/maru-runner\/model$/,
          replacement: resolve(__dirname, '../../packages/runner/src/model.ts'),
        },
      ],
    },
  },
})
