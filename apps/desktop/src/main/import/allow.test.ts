import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLAUDE_CODE_ALLOW,
  CODEX_ALLOW,
  GROK_BOT_ALLOW,
  listAllowlisted,
  matchesAllowlist,
  type AllowRule,
} from './allow.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('allowlist copy', () => {
  it('matches the server table', () => {
    const source = readFileSync(
      fileURLToPath(
        new URL('../../../../../apps/server/src/import/agents/registry.ts', import.meta.url),
      ),
      'utf8',
    )
    expect(parseAllow(source, 'CLAUDE_CODE_ALLOW')).toEqual(CLAUDE_CODE_ALLOW)
    expect(parseAllow(source, 'CODEX_ALLOW')).toEqual(CODEX_ALLOW)
    expect(parseAllow(source, 'GROK_BOT_ALLOW')).toEqual(GROK_BOT_ALLOW)
  })

  it('matches the same paths the server walker keeps', () => {
    expect(matchesAllowlist('CLAUDE.md', CLAUDE_CODE_ALLOW)).toBe(true)
    expect(matchesAllowlist('projects/demo/session.jsonl', CLAUDE_CODE_ALLOW)).toBe(true)
    expect(matchesAllowlist('projects/demo/memory/note.md', CLAUDE_CODE_ALLOW)).toBe(true)
    expect(matchesAllowlist('commands/foo.md', CLAUDE_CODE_ALLOW)).toBe(true)
    expect(matchesAllowlist('skills/demo/SKILL.md', CLAUDE_CODE_ALLOW)).toBe(true)
    expect(matchesAllowlist('skills/synced/demo/SKILL.md', CLAUDE_CODE_ALLOW)).toBe(false)
    expect(matchesAllowlist('auth.json', CLAUDE_CODE_ALLOW)).toBe(false)
    expect(matchesAllowlist('../secret.md', CLAUDE_CODE_ALLOW)).toBe(false)

    expect(matchesAllowlist('AGENTS.md', CODEX_ALLOW)).toBe(true)
    expect(matchesAllowlist('sessions/2026/01/02/rollout-demo.jsonl', CODEX_ALLOW)).toBe(true)
    expect(matchesAllowlist('memories/note.md', CODEX_ALLOW)).toBe(true)
    expect(matchesAllowlist('skills/.system/hidden/SKILL.md', CODEX_ALLOW)).toBe(false)
    expect(matchesAllowlist('prompts/hello.md', CODEX_ALLOW)).toBe(true)
    expect(matchesAllowlist('prompts/nested/nope.md', CODEX_ALLOW)).toBe(false)

    expect(matchesAllowlist('deleted-agents.json', GROK_BOT_ALLOW)).toBe(true)
    expect(
      matchesAllowlist('agents/00000000-0000-4000-8000-000000000001/profile.json', GROK_BOT_ALLOW),
    ).toBe(true)
    expect(matchesAllowlist('workflows/demo/SKILL.md', GROK_BOT_ALLOW)).toBe(true)
    expect(matchesAllowlist('bundle.zip', GROK_BOT_ALLOW)).toBe(false)
  })

  it('lists regular allowlisted files and skips links', async () => {
    const root = mkdtempSync(join(tmpdir(), 'maru-allow-'))
    roots.push(root)
    write(root, 'AGENTS.md', 'instructions\n')
    write(root, 'auth.json', 'secret\n')
    write(root, 'memories/note.md', 'note\n')
    write(root, 'skills/.system/hidden/SKILL.md', 'hidden\n')
    symlinkSync(join(root, 'AGENTS.md'), join(root, 'memories', 'link.md'))
    expect(await listAllowlisted(root, CODEX_ALLOW)).toEqual(['AGENTS.md', 'memories/note.md'])
  })
})

function write(root: string, relativePath: string, body: string): void {
  const absolute = join(root, ...relativePath.split('/'))
  mkdirSync(join(absolute, '..'), { recursive: true })
  writeFileSync(absolute, body)
}

function parseAllow(source: string, name: string): AllowRule[] {
  const marker = `export const ${name}: readonly AllowRule[] = [`
  const start = source.indexOf(marker)
  if (start < 0) throw new Error(`missing ${name}`)
  const end = source.indexOf('];', start)
  if (end < 0) throw new Error(`unterminated ${name}`)
  const body = source.slice(start + marker.length, end)
  const rules: AllowRule[] = []
  const pattern = /\{\s*include:\s*"([^"]+)"(?:,\s*exclude:\s*\[([^\]]*)\])?\s*\}/g
  for (const match of body.matchAll(pattern)) {
    const include = match[1]
    if (include === undefined) continue
    const excluded = match[2]
    if (excluded === undefined) {
      rules.push({ include })
      continue
    }
    const exclude = [...excluded.matchAll(/"([^"]+)"/g)].map((part) => part[1] ?? '')
    rules.push({ include, exclude })
  }
  if (rules.length === 0) throw new Error(`no rules in ${name}`)
  return rules
}
