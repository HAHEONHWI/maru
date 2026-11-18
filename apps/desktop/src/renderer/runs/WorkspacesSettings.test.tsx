// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_LOCATION,
  NOTIFY_DEFAULTS,
  PLACE_DEFAULTS,
  sshLocation,
  type NodeStatus,
  type WorkspaceCandidate,
  type WorkspacesSettings as Settings,
  type WorkspacesSettingsView,
} from '../../shared/runs'
import { UiProvider } from '../assistant/ui'
import { locationControlKind } from './locationControl'
import { WorkspacesSettings } from './WorkspacesSettings'

// Radix radios inside a form measure themselves; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const view = (settings: Settings): WorkspacesSettingsView => ({
  settings,
  locations: [
    { id: LOCAL_LOCATION, kind: 'local', label: 'This Mac' },
    ...settings.remotes.map((remote) => ({
      id: sshLocation(remote.host),
      kind: 'ssh' as const,
      label: remote.host,
    })),
  ],
  recentFolders: {},
  fromEnv: [],
})

const EMPTY: Settings = {
  local: PLACE_DEFAULTS.local,
  remotes: [],
  defaultLocation: LOCAL_LOCATION,
  ...NOTIFY_DEFAULTS,
}

async function renderSettings(
  initial: Settings = EMPTY,
  node: NodeStatus = { kind: 'paired', name: 'test-box', connected: true, pendingApproval: false },
  candidates: WorkspaceCandidate[] = [],
) {
  const runs = {
    settings: vi.fn(async () => view(initial)),
    saveSettings: vi.fn(async (settings: Settings) => ({
      ok: true as const,
      view: view(settings),
    })),
    nodeStatus: vi.fn(async () => node),
    candidates: vi.fn(async () => candidates),
    testHost: vi.fn(async () => ({ ok: true as const, tmux: true })),
  }
  Object.assign(window, {
    maru: {
      runs,
      assistant: {
        snapshot: vi.fn(async () => ({
          index: {
            connection: { kind: 'connecting' },
            agents: [
              {
                id: 'chief',
                name: 'Chief',
                emoji: null,
                title: null,
                isDefault: true,
                status: 'idle',
                unread: 0,
                activity: null,
              },
            ],
            sessions: [],
            routines: [],
          },
          runs: [],
          subagents: [],
        })),
      },
    },
  })
  render(
    <UiProvider container={null}>
      <WorkspacesSettings />
    </UiProvider>,
  )
  await screen.findByRole('heading', { name: 'This Mac' })
  return runs
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  })
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'maru')
})

describe('WorkspacesSettings', () => {
  it('adds a host, makes it the default, and saves both', async () => {
    const runs = await renderSettings()

    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const host = screen.getByRole('group', { name: 'new host' })
    fireEvent.change(within(host).getByLabelText('ssh host'), {
      target: { value: 'home-server' },
    })
    fireEvent.click(screen.getByRole('radio', { name: 'home-server' }))
    await save()

    expect(runs.saveSettings).toHaveBeenCalledWith({
      local: PLACE_DEFAULTS.local,
      remotes: [{ host: 'home-server', ...PLACE_DEFAULTS.ssh }],
      defaultLocation: sshLocation('home-server'),
      ...NOTIFY_DEFAULTS,
    })
    expect(screen.getByText(/^Saved\./)).toBeTruthy()
  })

  it('switches Default location to a menu when host names do not fit the segments', async () => {
    const long = 'build-server-with-a-long-hostname.example.com'
    const runs = await renderSettings({
      ...EMPTY,
      remotes: [{ host: long, ...PLACE_DEFAULTS.ssh }],
    })

    expect(screen.queryByRole('radio', { name: long })).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Default location: This Mac' }), {
      key: 'Enter',
    })
    await act(async () => undefined)
    fireEvent.click(screen.getByRole('menuitemradio', { name: long }))
    await save()

    expect(runs.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ defaultLocation: sshLocation(long) }),
    )
  })

  it('removing the default host saves this computer as the default', async () => {
    const runs = await renderSettings({
      ...EMPTY,
      remotes: [{ host: 'home-server', ...PLACE_DEFAULTS.ssh }],
      defaultLocation: sshLocation('home-server'),
    })

    fireEvent.click(screen.getByRole('button', { name: 'Remove home-server' }))
    await save()

    expect(runs.saveSettings).toHaveBeenCalledWith({ ...EMPTY })
  })

  it('shows why a host is invalid and does not save', async () => {
    const runs = await renderSettings()

    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    fireEvent.change(screen.getByLabelText('ssh host'), { target: { value: '-oProxyCommand' } })
    await save()

    expect(runs.saveSettings).not.toHaveBeenCalled()
    expect(screen.getByText(/Enter an ssh host or alias/)).toBeTruthy()
  })

  it.each<[NodeStatus, string]>([
    [
      { kind: 'paired', name: 'test-box', connected: true, pendingApproval: false },
      'Paired · agents can act on this Mac',
    ],
    [
      { kind: 'paired', name: 'test-box', connected: false, pendingApproval: false },
      'Paired · offline',
    ],
    [
      { kind: 'paired', name: 'test-box', connected: true, pendingApproval: true },
      'Paired · waiting for approval on the Gateway',
    ],
    [{ kind: 'not-paired', hostname: 'test-box' }, 'Not paired'],
    [{ kind: 'unavailable', reason: 'Needs operator.read.' }, 'Needs operator.read.'],
  ])('reports the OpenClaw node status %#', async (node, line) => {
    await renderSettings(EMPTY, node)

    expect(await screen.findByText(line)).toBeTruthy()
    const docs = screen.getByRole('link', { name: 'How pairing works' })
    expect(docs.getAttribute('href')).toBe('https://docs.openclaw.ai/nodes/pairing-and-status')
    expect(docs.getAttribute('target')).toBe('_blank')
  })

  it('recommends the Gateway host and adds it with one click', async () => {
    const runs = await renderSettings(EMPTY, undefined, [
      {
        source: 'gateway',
        label: 'gateway-box',
        detail: 'Runs your Gateway.',
        suggested: { host: 'gateway-box', session: 'maru', root: '~/.maru/runs' },
      },
    ])
    await screen.findByRole('heading', { name: 'Add gateway-box as an SSH workspace' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    })

    expect(runs.testHost).toHaveBeenCalledWith('gateway-box')
    expect(runs.saveSettings).toHaveBeenCalledWith({
      ...EMPTY,
      remotes: [{ host: 'gateway-box', session: 'maru', root: '~/.maru/runs' }],
    })
    expect(screen.getByRole('group', { name: 'gateway-box' })).toBeTruthy()
  })
})

describe('locationControlKind', () => {
  it('keeps segments for up to three short names', () => {
    expect(locationControlKind(['This Mac', 'test-box', 'home-server'])).toBe('segmented')
  })

  it('uses a menu for long names or more than three places', () => {
    expect(locationControlKind(['This Mac', 'workstation-long-name'])).toBe('select')
    expect(locationControlKind(['This Mac', 'a', 'b', 'c'])).toBe('select')
  })
})
