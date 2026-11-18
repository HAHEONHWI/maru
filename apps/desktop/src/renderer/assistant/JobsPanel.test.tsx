// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JobView } from '@chaeyn/maru-jobs'
import type { WorkersApi, WorkersGap, WorkersSnapshot } from '../../shared/jobs'
import { AssistantContext, type AssistantEnvironment } from './context'
import { JobsPanel } from './JobsPanel'
import type { AssistantState } from './store'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const build: JobView = {
  version: 1,
  id: 'a',
  title: 'Build',
  kind: 'ci',
  where: { kind: 'cloud', label: 'github' },
  status: 'running',
  startedAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:01:00.000Z',
  source: 'record',
  stale: false,
  capabilities: [],
}

const heartbeat: JobView = {
  ...build,
  id: 'cron:heartbeat:run-1',
  title: 'heartbeat-test',
  kind: 'cron',
  where: { kind: 'gateway', label: 'gateway host' },
  status: 'cancelled',
  source: 'cron',
}

function renderPanel(workers: JobView[], gaps: WorkersGap[] = []) {
  const snapshot: WorkersSnapshot = {
    agentId: 'chief',
    sessionKey: null,
    workers,
    gaps,
    fetchedAt: 0,
  }
  const jobs = {
    watch: (_input, callback) => {
      callback(snapshot)
      return () => undefined
    },
  } as Partial<WorkersApi> as WorkersApi
  const state = {
    view: { kind: 'agent', agentId: 'chief' },
    index: { agents: [{ id: 'chief', name: 'Chief' }], sessions: [], routines: [] },
  } as unknown as AssistantState
  const store = { subscribe: () => () => undefined, getState: () => state }
  const environment = { workers: jobs, store } as unknown as AssistantEnvironment
  return render(
    <AssistantContext.Provider value={environment}>
      <JobsPanel state={state} agentId="chief" now={Date.parse('2026-11-17T10:02:00.000Z')} />
    </AssistantContext.Provider>,
  )
}

describe('JobsPanel', () => {
  it('hides routine runs by default and shows them with the toggle', () => {
    renderPanel([build, heartbeat])
    expect(screen.getByText('Build')).toBeTruthy()
    expect(screen.queryByText('heartbeat-test')).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: 'Show routine runs' }))
    expect(screen.getByText('heartbeat-test')).toBeTruthy()
    expect(screen.getByText('Build')).toBeTruthy()
  })

  it('shows no routine toggle when there are no routine runs', () => {
    renderPanel([build])
    expect(screen.queryByRole('switch', { name: 'Show routine runs' })).toBeNull()
  })

  it('logs Gateway gaps instead of rendering them', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
    const { container } = renderPanel([build], ['workspace-list'])
    expect(container.textContent).not.toContain('Gateway gaps')
    expect(container.textContent).not.toContain('workspace-list')
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('workspace-list'))
  })
})
