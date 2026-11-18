// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_LOCATION,
  PLACE_DEFAULTS,
  sessionKey,
  sshLocation,
  type LocatedRun,
  type LocationCapabilities,
  type LocationId,
  type RunId,
  type RunsApi,
  type RunsListing,
  type TerminalSummary,
} from '../../shared/runs'
import * as workspaceStore from '../workspace/workspaceStore'
import { RunsPanel } from './RunsPanel'

// Radix radios inside a form measure themselves; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const HOME = sshLocation('home-server')

const run = (id: string, location: LocationId): LocatedRun => ({
  id: id as RunId,
  key: sessionKey({ kind: 'run', location, id: id as RunId }),
  location,
  name: id,
  state: 'running',
  startedAt: Date.now() - 60_000,
  endedAt: null,
  lastActivityAt: Date.now(),
  lastLine: null,
  resultFirstLine: null,
  reported: false,
  live: true,
  engine: 'claude-code',
  ownerSession: null,
  notifyComplete: true,
})

const shell = (id: string, persistent: boolean): TerminalSummary => ({
  key: sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: id as RunId }),
  location: LOCAL_LOCATION,
  name: id,
  cwd: '~/dev/app',
  persistent,
})

const LISTING: RunsListing = {
  locations: [
    { id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null },
    { id: HOME, kind: 'ssh', label: 'home-server', problem: 'Permission denied (publickey).' },
  ],
  runs: [run('fix-login', LOCAL_LOCATION)],
  terminals: [shell('shell-1', false)],
}

const capabilities = (
  location: LocationId,
  extra: Partial<LocationCapabilities> = {},
): LocationCapabilities => ({
  location,
  tmux: true,
  engines: { 'claude-code': true, cursor: true },
  problem: null,
  ...extra,
})

function runsApi(caps: Record<string, LocationCapabilities>) {
  const api = {
    list: vi.fn(async () => LISTING),
    attach: vi.fn(async (key: string) =>
      key.startsWith('term/')
        ? { kind: 'live' as const, control: 'control' as const }
        : { kind: 'live' as const, control: 'watching' as const },
    ),
    detach: vi.fn(),
    input: vi.fn(),
    resize: vi.fn(),
    scroll: vi.fn(),
    stop: vi.fn(async () => ({ ok: true as const })),
    setControl: vi.fn(async () => 'control' as const),
    settings: vi.fn(async () => ({
      settings: {
        local: PLACE_DEFAULTS.local,
        remotes: [{ host: 'home-server', ...PLACE_DEFAULTS.ssh }],
        defaultLocation: LOCAL_LOCATION,
        notifyRunComplete: true,
        defaultNotifyBotId: null,
      },
      locations: LISTING.locations,
      recentFolders: { [LOCAL_LOCATION]: ['~/dev/app'] },
      fromEnv: [],
    })),
    saveSettings: vi.fn(),
    capabilities: vi.fn(async (location: LocationId) => caps[location] ?? capabilities(location)),
    openTerminal: vi.fn(async () => ({ ok: true as const, terminal: shell('shell-2', true) })),
    closeTerminal: vi.fn(async () => ({ ok: true as const })),
    launch: vi.fn(async () => ({
      ok: true as const,
      key: sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'new-run' as RunId }),
    })),
    nodeStatus: vi.fn(),
    copy: vi.fn(async () => undefined),
    readClipboard: vi.fn(async () => ''),
    onData: vi.fn(() => () => undefined),
    onStatus: vi.fn(() => () => undefined),
    onChanged: vi.fn(() => () => undefined),
  } satisfies RunsApi
  return api
}

async function renderPanel(caps: Record<string, LocationCapabilities> = {}) {
  const api = runsApi(caps)
  Object.assign(window, { maru: { runs: api } })
  render(<RunsPanel />)
  await screen.findByRole('button', { name: /fix-login/ })
  return api
}

afterEach(() => {
  cleanup()
  workspaceStore.resetWorkspaceState()
  Reflect.deleteProperty(window, 'maru')
})

describe('RunsPanel', () => {
  it('badges each run and terminal with its location and names the location that failed', async () => {
    await renderPanel()

    expect(screen.getByRole('button', { name: /fix-login/ }).textContent).toContain('This Mac')
    const terminal = screen.getByRole('button', { name: /shell-1/ })
    expect(terminal.textContent).toContain('This Mac')
    expect(terminal.textContent).toContain('Not kept after quit')
    expect(screen.getByRole('alert').textContent).toBe(
      'home-server: Permission denied (publickey).',
    )
  })

  it('disables an engine the location lacks and says so', async () => {
    await renderPanel({
      [LOCAL_LOCATION]: capabilities(LOCAL_LOCATION, {
        engines: { 'claude-code': true, cursor: false },
      }),
      [HOME]: capabilities(HOME, { engines: { 'claude-code': false, cursor: false } }),
    })
    fireEvent.click(screen.getByRole('button', { name: 'New run' }))
    const dialog = await screen.findByRole('dialog', { name: 'New run' })

    const cursor = await within(dialog).findByRole('radio', { name: 'Cursor' })
    expect(cursor.hasAttribute('disabled')).toBe(true)
    expect(within(dialog).getByText('Cursor is not installed on This Mac.')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('radio', { name: 'home-server' }))
    expect(
      await within(dialog).findByText(
        'Neither Claude Code nor Cursor is installed on home-server.',
      ),
    ).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText('Prompt'), { target: { value: 'Fix it' } })
    expect(within(dialog).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(
      true,
    )
  })

  it('starts a run where the user chose and opens it in a workspace pane', async () => {
    const open = vi.spyOn(workspaceStore, 'openSessionInPane')
    const api = await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'New run' }))
    const dialog = await screen.findByRole('dialog', { name: 'New run' })
    await within(dialog).findByRole('radio', { name: 'Claude Code', checked: true })

    fireEvent.change(within(dialog).getByLabelText('Prompt'), {
      target: { value: 'Fix the login test' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: '~/dev/app' }))
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }))
    })

    expect(api.launch).toHaveBeenCalledWith({
      location: LOCAL_LOCATION,
      engine: 'claude-code',
      folder: '~/dev/app',
      prompt: 'Fix the login test',
      notify: true,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(open).toHaveBeenCalledWith(
      sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'new-run' as RunId }),
      { intoPaneId: undefined },
    )
    // List stays; the terminal is in the workspace, not full height in the rail.
    expect(screen.getByRole('button', { name: 'New terminal' })).toBeTruthy()
  })

  it('opens New terminal right away at the last used place, without a dialog', async () => {
    window.localStorage.setItem(
      'maru.last-terminal',
      JSON.stringify({ location: LOCAL_LOCATION, folder: '~/dev/app' }),
    )
    const open = vi.spyOn(workspaceStore, 'openSessionInPane')
    const api = await renderPanel()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.openTerminal).toHaveBeenCalledWith({ location: LOCAL_LOCATION, folder: '~/dev/app' })
    expect(open).toHaveBeenCalledWith(shell('shell-2', true).key, { intoPaneId: undefined })
    window.localStorage.removeItem('maru.last-terminal')
  })

  it('opens New terminal at this machine home when nothing was used yet', async () => {
    window.localStorage.removeItem('maru.last-terminal')
    const api = await renderPanel()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    })
    expect(api.openTerminal).toHaveBeenCalledWith({ location: LOCAL_LOCATION, folder: '~' })
    expect(JSON.parse(window.localStorage.getItem('maru.last-terminal') ?? 'null')).toEqual({
      location: LOCAL_LOCATION,
      folder: '~',
    })
  })

  it('opens an existing terminal in a pane and keeps the list', async () => {
    const open = vi.spyOn(workspaceStore, 'openSessionInPane')
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /shell-1/ }))
    expect(open).toHaveBeenCalledWith(LISTING.terminals[0]?.key)
    expect(screen.getByRole('button', { name: 'New terminal' })).toBeTruthy()
  })
})
