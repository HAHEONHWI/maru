import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { trustFolderScript } from './workspace.js'

const dirs: string[] = []

function world(): { readonly config: string; readonly folder: string; readonly file: string } {
  const config = mkdtempSync(join(tmpdir(), 'trust-config-'))
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'trust-folder-')))
  dirs.push(config, folder)
  return { config, folder, file: join(config, '.claude.json') }
}

function trust(config: string, folder: string): void {
  execFileSync('sh', ['-c', trustFolderScript('claude-code')], {
    cwd: folder,
    env: { ...process.env, CLAUDE_CONFIG_DIR: config },
  })
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('trusting the run folder for Claude Code', () => {
  it('records the folder as trusted and keeps everything else', () => {
    const { config, folder, file } = world()
    writeFileSync(file, JSON.stringify({ theme: 'dark', projects: { '/other': { allowedTools: ['x'] } } }), {
      mode: 0o640,
    })
    trust(config, folder)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      theme: 'dark',
      projects: { '/other': { allowedTools: ['x'] }, [folder]: { hasTrustDialogAccepted: true } },
    })
    expect(statSync(file).mode & 0o777).toBe(0o640)
  })

  it('creates the file when Claude Code has none yet', () => {
    const { config, folder, file } = world()
    trust(config, folder)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      projects: { [folder]: { hasTrustDialogAccepted: true } },
    })
  })

  it('does not rewrite a folder already trusted, or a file it cannot read', () => {
    const { config, folder, file } = world()
    const trusted = JSON.stringify({ projects: { [folder]: { hasTrustDialogAccepted: true } } })
    writeFileSync(file, trusted)
    trust(config, folder)
    expect(readFileSync(file, 'utf8')).toBe(trusted)
    writeFileSync(file, '{ not json')
    trust(config, folder)
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })

  it('writes to the Claude Code folder the run is launched with', () => {
    const shared = world()
    const account = world()
    execFileSync('sh', ['-c', trustFolderScript('claude-code', { CLAUDE_CONFIG_DIR: account.config })], {
      cwd: shared.folder,
      env: { ...process.env, CLAUDE_CONFIG_DIR: shared.config },
    })
    expect(JSON.parse(readFileSync(account.file, 'utf8'))).toEqual({
      projects: { [shared.folder]: { hasTrustDialogAccepted: true } },
    })
    expect(() => readFileSync(shared.file, 'utf8')).toThrow()
  })

  it('touches nothing for another engine', () => {
    expect(trustFolderScript('cursor')).toBe('')
    expect(trustFolderScript('codex')).toBe('')
  })
})
