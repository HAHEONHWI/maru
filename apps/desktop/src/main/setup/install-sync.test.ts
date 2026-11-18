import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { REQUIRED_TOOLS } from '../../shared/required-tools'

describe('install.sh sync', () => {
  const installSh = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../../../scripts/install.sh'),
    'utf8',
  )

  it('embeds every package install recipe from the catalog', () => {
    for (const tool of REQUIRED_TOOLS) {
      for (const command of Object.values(tool.install)) {
        if (!command || command.includes('curl')) continue
        expect(installSh, `missing ${tool.id} recipe: ${command}`).toContain(command)
      }
    }
  })

  it('documents --no-deps and Homebrew bootstrap print', () => {
    expect(installSh).toContain('--no-deps')
    expect(installSh).toContain('Homebrew/install/HEAD/install.sh')
  })
})
