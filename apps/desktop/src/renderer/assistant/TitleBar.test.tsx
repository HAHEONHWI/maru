// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TitleBar } from './TitleBar'
import { UiProvider } from './ui'

const dispatch = vi.fn()

vi.mock('./context', async () => {
  const actual = await vi.importActual<typeof import('./context')>('./context')
  return {
    ...actual,
    useAssistant: () => ({
      store: { dispatch, getState: () => ({}) },
      platform: 'darwin',
    }),
    useAssistantState: () => ({
      view: null,
      rail: { open: true, tab: 'workers' },
      index: { agents: [], sessions: [], connection: { kind: 'connected' } },
    }),
    useNow: () => 0,
    usePortalContainer: () => document.body,
    shortcutLabel: () => '⌘K',
  }
})

vi.mock('./store', () => ({
  selectCurrentAgent: () => null,
}))

vi.mock('./agentAppearance', () => ({
  useResolvedAppearance: () => ({ displayName: 'Bot' }),
}))

describe('TitleBar sidebar toggle', () => {
  afterEach(() => {
    cleanup()
    dispatch.mockReset()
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
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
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
})
