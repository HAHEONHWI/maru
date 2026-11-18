import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../../')
const channelScript = join(repoRoot, 'scripts/desktop-channel-version.mjs')
const legacyScript = join(repoRoot, 'scripts/desktop-dev-version.mjs')

function run(script: string, args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
}

describe('desktop channel version helpers', () => {
  it('prints next-minor nightly and beta versions', () => {
    const nightly = run(channelScript, ['nightly', '31'])
    expect(nightly.status).toBe(0)
    expect(nightly.stdout.trim()).toMatch(/^\d+\.\d+\.0-nightly\.31$/)

    const beta = run(channelScript, ['beta', '4'])
    expect(beta.status).toBe(0)
    expect(beta.stdout.trim()).toMatch(/^\d+\.\d+\.0-beta\.4$/)

    const nightlyBase = nightly.stdout.trim().replace(/-nightly\.\d+$/, '')
    const betaBase = beta.stdout.trim().replace(/-beta\.\d+$/, '')
    expect(nightlyBase).toBe(betaBase)
  })

  it('rejects unknown channels and missing run numbers', () => {
    expect(run(channelScript, ['canary', '1']).status).not.toBe(0)
    expect(run(channelScript, ['nightly']).status).not.toBe(0)
  })

  it('keeps desktop-dev-version.mjs as a Nightly wrapper', () => {
    const result = run(legacyScript, ['9'])
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.0-nightly\.9$/)
  })
})
