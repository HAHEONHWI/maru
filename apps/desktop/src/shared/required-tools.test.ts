import { describe, expect, it } from 'vitest'
import {
  HOMEBREW_INSTALL_COMMAND,
  REQUIRED_TOOLS,
  installCommandFor,
  missingRequired,
  parseHostOs,
  parsePackageManager,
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

  it('lists libfuse2 as required on Linux only', () => {
    expect(toolsForOs('linux').some((tool) => tool.id === 'libfuse2')).toBe(true)
    expect(toolsForOs('darwin').some((tool) => tool.id === 'libfuse2')).toBe(false)
  })

  it('picks package-manager install commands', () => {
    const tmux = REQUIRED_TOOLS.find((tool) => tool.id === 'tmux')
    expect(tmux).toBeTruthy()
    if (!tmux) return
    expect(installCommandFor(tmux, 'darwin', 'brew')).toBe('brew install tmux')
    expect(installCommandFor(tmux, 'linux', 'apt')).toBe('sudo apt-get install -y tmux')
    expect(installCommandFor(tmux, 'linux', 'pacman')).toBe('sudo pacman -S --noconfirm tmux')
  })

  it('falls back to other for optional CLIs', () => {
    const claude = REQUIRED_TOOLS.find((tool) => tool.id === 'claude-code')
    expect(claude).toBeTruthy()
    if (!claude) return
    expect(installCommandFor(claude, 'darwin', 'none')).toMatch(/claude\.ai\/install/)
  })
})

describe('parseSetupProbe', () => {
  it('parses os, package manager, and tool lines', () => {
    const result = parseSetupProbe(`
os Darwin
pkg brew
tool tmux present
tool libfuse2 missing
tool claude-code missing
tool cursor present
`)
    expect(result.os).toBe('darwin')
    expect(result.packageManager).toBe('brew')
    expect(result.tools.tmux).toBe(true)
    expect(result.tools.libfuse2).toBe(false)
    expect(result.tools.cursor).toBe(true)
  })

  it('maps uname and pkg aliases', () => {
    expect(parseHostOs('Linux')).toBe('linux')
    expect(parsePackageManager('apt-get')).toBe('apt')
    expect(parsePackageManager('yum')).toBe('dnf')
  })

  it('builds rows and missing required list', () => {
    const probe = parseSetupProbe(
      `os Linux\npkg apt\ntool tmux missing\ntool libfuse2 present\ntool claude-code missing\ntool cursor missing\n`,
    )
    const rows = setupRowsFor(probe)
    expect(rows.find((row) => row.tool.id === 'tmux')?.command).toBe('sudo apt-get install -y tmux')
    expect(missingRequired(probe).map((tool) => tool.id)).toEqual(['tmux'])
  })

  it('marks brew-needed when Homebrew is absent on macOS', () => {
    const probe = parseSetupProbe(
      `os Darwin\npkg none\ntool tmux missing\ntool libfuse2 missing\ntool claude-code missing\ntool cursor missing\n`,
    )
    const tmux = setupRowsFor(probe).find((row) => row.tool.id === 'tmux')
    expect(tmux?.needsHomebrew).toBe(true)
    expect(tmux?.command).toBeNull()
    expect(HOMEBREW_INSTALL_COMMAND).toContain('Homebrew/install')
  })
})

describe('setupProbeScript', () => {
  it('emits detectable markers for each catalog tool', () => {
    const script = setupProbeScript()
    expect(script).toContain("echo 'tool tmux present'")
    expect(script).toContain("echo 'tool claude-code missing'")
    expect(script).toContain("echo 'tool libfuse2 present'")
  })
})
