// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, Run, Session } from '../../shared/assistant'
import {
  LOCAL_LOCATION,
  PLACE_DEFAULTS,
  sessionKey,
  type LocatedRun,
  type RunId,
  type RunsApi,
  type RunsListing,
} from '../../shared/runs'
import * as workspaceStore from '../workspace/workspaceStore'
import { activityRunsVisible } from './activityList'
import { ActivityRuns } from './ActivityRuns'

afterEach(() => {
  cleanup()
  workspaceStore.resetWorkspaceState()
  Reflect.deleteProperty(window, 'maru')
})

const agents: Agent[] = [
  {
    id: 'research',
    name: 'Research',
    emoji: null,
    title: null,
    isDefault: true,
    status: 'working',
    unread: 0,
    activity: null,
  },
]

const sessions = new Map<string, Session>([
  [
    'agent:research:main',
    {
      key: 'agent:research:main',
      agentId: 'research',
      title: 'Scan papers',
      preview: '',
      updatedAt: 1,
      unread: false,
      running: true,
      briefing: false,
    },
  ],
])

const chatRuns: Run[] = [
  {
    runId: 'chat-1',
    sessionKey: 'agent:research:main',
    agentId: 'research',
    state: 'running',
    startedAt: Date.now() - 30_000,
    endedAt: null,
    progress: 'Reading abstract…',
    draft: '',
    error: null,
    steps: [],
  },
]

const background: LocatedRun = {
  id: 'train-eval' as RunId,
  key: sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'train-eval' as RunId }),
  location: LOCAL_LOCATION,
  name: 'train-eval',
  state: 'running',
  startedAt: Date.now() - 60_000,
  endedAt: null,
  lastActivityAt: Date.now(),
  lastLine: 'epoch 38/40',
  resultFirstLine: null,
  reported: false,
  live: true,
  engine: 'claude-code',
  ownerSession: 'agent:research:main',
  notifyComplete: true,
}

const LISTING: RunsListing = {
  locations: [{ id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null }],
  runs: [background],
  terminals: [],
}

function stubRunsApi(listing: RunsListing = LISTING): RunsApi {
  return {
    list: vi.fn(async () => listing),
    attach: vi.fn(async () => ({ kind: 'live' as const, control: 'watching' as const })),
    detach: vi.fn(),
    input: vi.fn(),
    resize: vi.fn(),
    scroll: vi.fn(),
    stop: vi.fn(async () => ({ ok: true as const })),
    setControl: vi.fn(async () => 'watching' as const),
    settings: vi.fn(async () => ({
      settings: {
        local: PLACE_DEFAULTS.local,
        remotes: [],
        defaultLocation: LOCAL_LOCATION,
        notifyRunComplete: true,
        defaultNotifyBotId: null,
      },
      locations: listing.locations,
      recentFolders: {},
      fromEnv: [],
    })),
    saveSettings: vi.fn(),
    capabilities: vi.fn(async () => ({
      location: LOCAL_LOCATION,
      tmux: true,
      engines: { 'claude-code': true, cursor: true },
      problem: null,
    })),
    openTerminal: vi.fn(),
    closeTerminal: vi.fn(),
    launch: vi.fn(),
    nodeStatus: vi.fn(),
    copy: vi.fn(async () => undefined),
    readClipboard: vi.fn(async () => ''),
    onData: vi.fn(() => () => undefined),
    onStatus: vi.fn(() => () => undefined),
    onChanged: vi.fn(() => () => undefined),
  }
}

describe('activityRunsVisible', () => {
  it('hides when there is nothing to show', () => {
    expect(
      activityRunsVisible({
        chatRuns: [],
        backgroundCount: 0,
        hasRunsBridge: true,
        hasLocationProblem: false,
      }),
    ).toBe(false)
  })

  it('shows while the listing is still loading', () => {
    expect(
      activityRunsVisible({
        chatRuns: [],
        backgroundCount: null,
        hasRunsBridge: true,
        hasLocationProblem: false,
      }),
    ).toBe(true)
  })
})

describe('ActivityRuns', () => {
  it('shows one Activity list with a Background badge and opens the run pane', async () => {
    const open = vi.spyOn(workspaceStore, 'openSessionInPane')
    const onOpenChat = vi.fn()
    Object.assign(window, { maru: { runs: stubRunsApi() } })

    render(
      <ActivityRuns
        agents={agents}
        chatRuns={chatRuns}
        sessions={sessions}
        now={Date.now()}
        onOpenChat={onOpenChat}
      />,
    )

    expect(await screen.findByRole('heading', { name: 'Activity' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Background runs' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Runs' })).toBeNull()

    const backgroundRow = await screen.findByRole('button', { name: /train-eval, background run/ })
    expect(backgroundRow.textContent).toContain('Background')
    expect(backgroundRow.textContent).toContain('Research')
    expect(backgroundRow.textContent).toContain('This Mac')

    fireEvent.click(backgroundRow)
    expect(open).toHaveBeenCalledWith(background.key)

    fireEvent.click(screen.getByRole('button', { name: /Scan papers/ }))
    expect(onOpenChat).toHaveBeenCalledWith('agent:research:main')
  })

  it('filters to background runs only', async () => {
    Object.assign(window, { maru: { runs: stubRunsApi() } })
    render(
      <ActivityRuns
        agents={agents}
        chatRuns={chatRuns}
        sessions={sessions}
        now={Date.now()}
        onOpenChat={vi.fn()}
      />,
    )
    await screen.findByRole('button', { name: /train-eval, background run/ })
    fireEvent.click(screen.getByRole('button', { name: 'Background' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Scan papers/ })).toBeNull()
    })
    expect(screen.getByRole('button', { name: /train-eval, background run/ })).toBeTruthy()
  })

  it('hides the card when chat and background lists are empty', async () => {
    Object.assign(window, {
      maru: {
        runs: stubRunsApi({
          locations: [{ id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null }],
          runs: [],
          terminals: [],
        }),
      },
    })
    const { container } = render(
      <ActivityRuns
        agents={agents}
        chatRuns={[]}
        sessions={sessions}
        now={Date.now()}
        onOpenChat={vi.fn()}
      />,
    )
    await waitFor(() => {
      expect(container.textContent).toBe('')
    })
  })
})
