import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { phaseTable } from './phase-times.mjs'

const script = fileURLToPath(new URL('./phase-times.mjs', import.meta.url))

test('passes the log through and writes the phases it saw to the job summary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phase-times-test-'))
  const summary = join(dir, 'summary.md')
  try {
    const input = ['vite build', '  • packaging  platform=darwin', '  • building  target=DMG', 'done', ''].join('\n')
    const r = spawnSync(
      process.execPath,
      [script, 'Package', 'compile=', 'package=• packaging', 'sign=executing custom sign', 'artifacts=• building\\s+target='],
      { input, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary } },
    )
    assert.equal(r.status, 0, r.stderr)
    assert.ok(r.stdout.startsWith(input), r.stdout)
    const written = readFileSync(summary, 'utf8')
    assert.match(written, /^### Package\n\n\| Phase \| m:ss \|\n\|---\|---\|\n\| compile \| 0:\d\d \|\n\| package \| 0:\d\d \|\n\| artifacts \| 0:\d\d \|\n\| total \| 0:\d\d \|\n$/)
    assert.ok(!written.includes('sign'), written)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('each phase lasts until the next one starts', () => {
  const table = phaseTable('Package', [{ label: 'sign', at: 0 }, { label: 'notarize', at: 30_000 }], 398_000)
  assert.match(table, /\| sign \| 0:30 \|\n\| notarize \| 6:08 \|\n\| total \| 6:38 \|/)
})

test('a phase without a label is rejected', () => {
  const r = spawnSync(process.execPath, [script, 'Package', '=x'], { input: '', encoding: 'utf8' })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /phase must be <label>=<regex>/)
})
