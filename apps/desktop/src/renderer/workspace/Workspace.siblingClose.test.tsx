// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultWorkspaceLayout } from '../../shared/workspace-layout'
import type { WorkersSnapshot } from '../../shared/jobs'
import { createPane, listPanes, resetPaneIds, splitPane, type LayoutNode } from './splitTree'
import {
  closeWorkspacePane,
  getWorkspaceState,
  hydrateWorkspace,
  resetWorkspaceState,
} from './workspaceStore'

/*
 * Regression for the owner bug: closing a terminal pane next to a chat pane
 * remounted the chat, which closed its Worker pane, emptied the composer, and
 * blanked the Worker list until the next push (#325).
 */

type Push = (snapshot: WorkersSnapshot) => void
const watchers = vi.hoisted(() => ({ list: [] as { push: Push; stopped: boolean }[] }))

vi.mock('../assistant/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../assistant/context')>()
  const workers = {
    watch: (_input: unknown, push: Push) => {
      const entry = { push, stopped: false }
      watchers.list.push(entry)
      return () => {
        entry.stopped = true
      }
    },
  }
  const store = {
    dispatch: () => undefined,
    getState: () => ({ view: null }),
    subscribe: () => () => undefined,
  }
  return {
    ...actual,
    useAssistant: () => ({ store, platform: 'darwin', workers }),
    useAssistantState: () => ({
      view: null,
      rail: { open: true, tab: 'workers' },
      index: { connection: { kind: 'connected' }, agents: [], sessions: [], routines: [] },
    }),
  }
})

vi.mock('../assistant/store', () => ({
  openSessionKey: () => null,
  selectAgents: () => [],
}))

vi.mock('./useWorkspaceKeyboard', () => ({ useWorkspaceKeyboard: () => undefined }))
vi.mock('./PaneSplitHandle', () => ({ PaneSplitHandle: () => <div role="separator" /> }))

const mounts = vi.hoisted(() => ({ count: {} as Record<string, number> }))

vi.mock('./PaneBodies', async () => {
  const { Composer } = await import('../assistant/Composer')
  const { useJobs } = await import('../assistant/useJobs')

  function WorkerList() {
    const snapshot = useJobs('research', 'agent:research:main')
    if (!snapshot) return null
    return (
      <ul aria-label="Workers">
        {snapshot.workers.map((worker) => (
          <li key={worker.id}>{worker.title}</li>
        ))}
      </ul>
    )
  }

  function PaneBody({ pane }: { pane: { id: string; kind: string } }) {
    useEffect(() => {
      mounts.count[pane.id] = (mounts.count[pane.id] ?? 0) + 1
    }, [pane.id])
    return (
      <section className="workspace-pane" data-testid={`pane-${pane.id}`}>
        {pane.kind === 'chat' ? (
          <>
            <WorkerList />
            <Composer
              placeholder="Message Research"
              draftKey="chat:agent:research:main"
              running={false}
              disabled={false}
              onSend={() => undefined}
              onAbort={() => undefined}
            />
          </>
        ) : (
          pane.kind
        )}
      </section>
    )
  }
  return { PaneBody }
})

import { composerDrafts } from '../assistant/composerDrafts'
import { PANE_SHOWN_EVENT } from '../assistant/stickToBottom'
import { UiProvider } from '../assistant/ui'
import { resetJobsCache } from '../assistant/useJobs'
import { Workspace } from './Workspace'

function snapshot(titles: string[]): WorkersSnapshot {
  return {
    agentId: 'research',
    sessionKey: 'agent:research:main',
    workers: titles.map((title, index) => ({ id: `w${index}`, title })) as never,
    gaps: [],
    fetchedAt: 1,
  }
}

function pushWorkers(titles: string[]) {
  act(() => {
    for (const watcher of watchers.list) if (!watcher.stopped) watcher.push(snapshot(titles))
  })
}

function renderWorkspace() {
  return render(<Workspace onOpenConnection={() => undefined} />, {
    wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider>,
  })
}

function chatWithTerminal(): LayoutNode {
  const chat = createPane('chat', 'agent:research:main', 'chat-1')
  return splitPane(chat, 'chat-1', 'row', createPane('terminal', null, 'term-1'), 'after')
}

beforeEach(() => {
  resetWorkspaceState()
  resetPaneIds()
  resetJobsCache()
  composerDrafts.reset()
  localStorage.clear()
  watchers.list = []
  mounts.count = {}
})

afterEach(() => {
  cleanup()
  resetWorkspaceState()
})

describe('closing a sibling pane', () => {
  it('keeps the chat pane mounted with its draft and Worker list', () => {
    hydrateWorkspace(createDefaultWorkspaceLayout(chatWithTerminal()), null)
    renderWorkspace()
    pushWorkers(['Fix the build'])
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
    fireEvent.change(input, { target: { value: 'half-written reply' } })
    expect(mounts.count).toEqual({ 'chat-1': 1, 'term-1': 1 })

    act(() => closeWorkspacePane('term-1'))

    expect(listPanes(getWorkspaceState().tree).map((pane) => pane.id)).toEqual(['chat-1'])
    expect(screen.queryByTestId('pane-term-1')).toBeNull()
    expect(mounts.count['chat-1']).toBe(1)
    expect(screen.getByRole('textbox', { name: 'Message Research' })).toBe(input)
    expect(input.value).toBe('half-written reply')
    expect(screen.getByRole('list', { name: 'Workers' }).textContent).toBe('Fix the build')
    // The same watch keeps running; nothing restarts the subscription.
    expect(watchers.list.filter((watcher) => !watcher.stopped)).toHaveLength(1)
    // The pane body still sits inside its slot.
    expect(
      document.querySelector('[data-pane-id="chat-1"] [data-testid="pane-chat-1"]'),
    ).not.toBeNull()
  })

  it('notifies the chat pane host when closing a sibling pane reattaches it', () => {
    hydrateWorkspace(createDefaultWorkspaceLayout(chatWithTerminal()), null)
    renderWorkspace()
    const host = document.querySelector('[data-pane-id="chat-1"] .workspace-slot-host')
    if (!host) throw new Error('missing chat host')
    const onShown = vi.fn()
    host.addEventListener(PANE_SHOWN_EVENT, onShown)

    act(() => closeWorkspacePane('term-1'))

    expect(onShown).toHaveBeenCalledTimes(1)
  })

  it('restores the draft and the Worker list at once even when the chat does remount', () => {
    hydrateWorkspace(createDefaultWorkspaceLayout(chatWithTerminal()), null)
    const first = renderWorkspace()
    pushWorkers(['Fix the build'])
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Research' }), {
      target: { value: 'kept across a remount' },
    })
    first.unmount()

    renderWorkspace()
    // Before the new watch pushes anything, the cached list and the draft are already there.
    expect(screen.getByRole('list', { name: 'Workers' }).textContent).toBe('Fix the build')
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' }).value,
    ).toBe('kept across a remount')
    pushWorkers(['Fix the build', 'Review PR'])
    expect(screen.getByRole('list', { name: 'Workers' }).textContent).toBe('Fix the buildReview PR')
  })

  it('persists the draft across a reload', () => {
    composerDrafts.set('chat:agent:research:main', 'survives reload')
    composerDrafts.flush()
    composerDrafts.reset()
    hydrateWorkspace(createDefaultWorkspaceLayout(createPane('chat', null, 'chat-1')), null)
    renderWorkspace()
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' }).value,
    ).toBe('survives reload')
  })
})
