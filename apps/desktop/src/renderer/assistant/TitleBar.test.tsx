// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCurrentLanguage } from '../../shared/i18n'
import { resetBotGroupsCache, seedBotGroups } from './groups'
import { TitleBar } from './TitleBar'
import { UiProvider } from './ui'

const dispatch = vi.fn()
let currentView: unknown = null

vi.mock('./context', async () => {
  const actual = await vi.importActual<typeof import('./context')>('./context')
  return {
    ...actual,
    useAssistant: () => ({
      store: { dispatch, getState: () => ({}) },
      platform: 'darwin',
    }),
    useAssistantState: () => ({
      view: currentView,
      runs: {},
      rail: { open: true, tab: 'workers' },
      index: { agents: [], sessions: [], server: { kind: 'connected' } },
    }),
    useNow: () => 0,
    usePortalContainer: () => document.body,
    shortcutLabel: () => '⌘K',
  }
})

vi.mock('./store', () => ({
  selectCurrentAgent: () => null,
  selectTranscript: () => null,
}))

vi.mock('./agentAppearance', () => ({
  useResolvedAppearance: () => ({ displayName: 'Bot' }),
}))

describe('TitleBar sidebar toggle', () => {
  afterEach(() => {
    cleanup()
    dispatch.mockReset()
    currentView = null
    window.localStorage.clear()
    resetBotGroupsCache()
  })

  it('calls onToggleCollapsed when the sidebar control is activated', () => {
    const onToggleCollapsed = vi.fn()
    render(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed
          onToggleCollapsed={onToggleCollapsed}
          onSearch={() => {}}
          onNewBot={() => {}}
        />
      </UiProvider>,
    )
    const toggle = screen.getByRole('button', { name: 'Expand sidebar' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-controls')).toBe('assistant-sidebar')
    fireEvent.click(toggle)
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1)
  })

  it('calls onNewBot when the New bot plus control is activated', () => {
    const onNewBot = vi.fn()
    render(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed={false}
          onToggleCollapsed={() => {}}
          onSearch={() => {}}
          onNewBot={onNewBot}
        />
      </UiProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'New bot' }))
    expect(onNewBot).toHaveBeenCalledTimes(1)
  })

  it('renders no Share entry and no Actions menu', () => {
    render(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed={false}
          onToggleCollapsed={() => {}}
          onSearch={() => {}}
          onNewBot={() => {}}
        />
      </UiProvider>,
    )
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /share/i })).toBeNull()
    expect(screen.queryByText(/share/i)).toBeNull()
  })

  it('opens Export from the conversation menu', async () => {
    render(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed={false}
          onToggleCollapsed={() => {}}
          onSearch={() => {}}
          onNewBot={() => {}}
        />
      </UiProvider>,
    )
    const menu = screen.getByRole('button', { name: 'Conversation menu' })
    await act(async () => {
      fireEvent.pointerDown(menu, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    })
    expect(await screen.findByRole('menuitem', { name: 'Export' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Library' })).toBeTruthy()
  })

  it('shows Team label and fallback name in the thread header for team views', () => {
    seedBotGroups([
      {
        id: 'design-review',
        name: 'Design review',
        coordinatorId: 'chief',
        memberIds: ['chief', 'research'],
        sessionKey: 'agent:chief:group-design-review',
        createdAt: 1,
        updatedAt: 1,
      },
    ])
    currentView = {
      kind: 'group',
      groupId: 'design-review',
      coordinatorId: 'chief',
      session: { kind: 'existing', key: 'agent:chief:group-design-review' },
    }
    const { rerender } = render(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed={false}
          onToggleCollapsed={() => {}}
          onSearch={() => {}}
          onNewBot={() => {}}
        />
      </UiProvider>,
    )
    expect(screen.getByLabelText('Design review, team')).toBeTruthy()
    expect(screen.getByText('Team')).toBeTruthy()

    currentView = {
      kind: 'group',
      groupId: 'missing',
      coordinatorId: 'chief',
      session: { kind: 'existing', key: 'agent:chief:group-missing' },
    }
    rerender(
      <UiProvider container={document.body}>
        <TitleBar
          collapsed={false}
          onToggleCollapsed={() => {}}
          onSearch={() => {}}
          onNewBot={() => {}}
        />
      </UiProvider>,
    )
    expect(screen.getByLabelText('Team, team')).toBeTruthy()
  })
})

describe('TitleBar in Korean', () => {
  afterEach(() => {
    cleanup()
    setCurrentLanguage('en', ['en-US'])
  })

  it('labels the toolbar controls in Korean', () => {
    setCurrentLanguage('ko', ['ko-KR'])
    render(
      <UiProvider container={document.body}>
        <TitleBar collapsed onToggleCollapsed={() => {}} onSearch={() => {}} onNewBot={() => {}} />
      </UiProvider>,
    )
    expect(screen.getByRole('button', { name: '사이드바 펼치기' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '새 봇' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '검색 (⌘K)' })).toBeTruthy()
  })
})
