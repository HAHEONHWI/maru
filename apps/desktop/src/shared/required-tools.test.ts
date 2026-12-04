import { describe, expect, it } from 'vitest'
import {
  HOMEBREW_INSTALL_COMMAND,
  REQUIRED_TOOLS,
  installCommandFor,
  missingRequired,
  parseHostOs,
  parsePackageManager,
  backgroundNotices,
  parseSetupProbe,
  setupProbeScript,
  setupRowsFor,
  toolsForOs,
} from './required-tools'

describe('required-tools catalog', () => {
  it('lists tmux as required on macOS and Linux', () => {
    const tmux = REQUIRED_TOOLS.find((tool) => tool.id === 'tmux')
    expect(tmux?.level).toBe('required')
    expect(tmux?.platforms).toEqual(['darwin', 'linux'])
  })

  it('requires tmux on Linux and does not ask for libfuse', () => {
    expect(toolsForOs('linux').map((tool) => tool.id)).toEqual(['tmux'])
    expect(setupProbeScript()).not.toContain('libfuse')
  })

  it('picks package-manager install commands', () => {
    const tmux = REQUIRED_TOOLS.find((tool) => tool.id === 'tmux')
    expect(tmux).toBeTruthy()
    if (!tmux) return
    expect(installCommandFor(tmux, 'darwin', 'brew')).toBe('brew install tmux')
    expect(installCommandFor(tmux, 'linux', 'apt')).toBe('sudo apt-get install -y tmux')
    expect(installCommandFor(tmux, 'linux', 'pacman')).toBe('sudo pacman -S --noconfirm tmux')
  })
})

describe('parseSetupProbe', () => {
  it('parses os, package manager, and tool lines', () => {
    const result = parseSetupProbe(`
os Darwin
pkg brew
tool tmux present
`)
    expect(result.os).toBe('darwin')
    expect(result.packageManager).toBe('brew')
    expect(result.tools.tmux).toBe(true)
  })

  it('maps uname and pkg aliases', () => {
    expect(parseHostOs('Linux')).toBe('linux')
    expect(parsePackageManager('apt-get')).toBe('apt')
    expect(parsePackageManager('yum')).toBe('dnf')
  })

  it('builds rows and missing required list', () => {
    const probe = parseSetupProbe(`os Linux\npkg apt\ntool tmux missing\n`)
    const rows = setupRowsFor(probe)
    expect(rows.find((row) => row.tool.id === 'tmux')?.command).toBe('sudo apt-get install -y tmux')
    expect(missingRequired(probe).map((tool) => tool.id)).toEqual(['tmux'])
  })

  it('marks brew-needed when Homebrew is absent on macOS', () => {
    const probe = parseSetupProbe(`os Darwin\npkg none\ntool tmux missing\n`)
    const tmux = setupRowsFor(probe).find((row) => row.tool.id === 'tmux')
    expect(tmux?.needsHomebrew).toBe(true)
    expect(tmux?.command).toBeNull()
    expect(HOMEBREW_INSTALL_COMMAND).toContain('Homebrew/install')
  })
})

describe('background install status', () => {
  const status = JSON.stringify({
    updatedAt: '2026-12-04T00:00:00.000Z',
    enabled: true,
    tools: [
      {
        id: 'tmux',
        version: null,
        state: 'installing',
        reason: null,
        command: 'brew install tmux',
      },
      { id: 'cua-driver', version: '0.60.2', state: 'failed', reason: 'exit 22', command: null },
      { id: 'other', version: null, state: 'failed', reason: 'x', command: null },
      { id: 'tmux', version: null, state: 'bogus', reason: null, command: null },
    ],
  })

  it('reads the daemon status line and keeps only the notices a person needs', () => {
    const probe = parseSetupProbe(`os Darwin\npkg brew\ntool tmux missing\ndeps ${status}\n`)
    expect(probe.background.map((row) => [row.id, row.state])).toEqual([
      ['tmux', 'installing'],
      ['cua-driver', 'failed'],
    ])
    expect(backgroundNotices(probe).map((row) => row.id)).toEqual(['tmux', 'cua-driver'])
    expect(
      backgroundNotices(
        parseSetupProbe('os Linux\ndeps {"tools":[{"id":"tmux","state":"installed"}]}'),
      ).length,
    ).toBe(0)
  })

  it('ignores a missing, broken, or oversized status', () => {
    expect(parseSetupProbe('os Linux\npkg apt\ntool tmux present\n').background).toEqual([])
    expect(parseSetupProbe('os Linux\ndeps {nope').background).toEqual([])
    const long = JSON.stringify({
      tools: [{ id: 'tmux', state: 'failed', reason: 'x'.repeat(601) }],
    })
    expect(parseSetupProbe(`os Linux\ndeps ${long}`).background[0]?.reason).toBeNull()
  })

  it('reads the status file the daemon writes, wherever MARU_HOME points', () => {
    expect(setupProbeScript()).toContain('${MARU_HOME:-$HOME/.maru}/deps/status.json')
  })
})

describe('setupProbeScript', () => {
  it('emits detectable markers for tmux only', () => {
    const script = setupProbeScript()
    expect(script).toContain("echo 'tool tmux present'")
    expect(script).toContain("echo 'tool tmux missing'")
    expect(script).not.toContain('claude')
    expect(script).not.toContain('cursor')
  })
})
