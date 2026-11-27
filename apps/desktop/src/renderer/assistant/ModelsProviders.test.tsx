// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex } from '../../shared/assistant'
import { clearUsageRings } from '../../shared/usage-ring-cache'
import { AssistantContext } from './context'
import { createFakeSubscriptions } from './fakeSubscriptions'
import { ModelsProviders } from './ModelsProviders'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const baseIndex: AssistantIndex = {
  server: { kind: 'connected' },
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
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Main',
      preview: 'Ready',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

function stubAssistantApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index: baseIndex, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function mount(api = createFakeSubscriptions()) {
  const store = createAssistantStore(stubAssistantApi())
  store.start()
  await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe('agent:chief:main'))
  render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        subscriptions: api,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={document.body}>
        <ModelsProviders />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return api
}

function row(text: string): HTMLElement {
  const item = screen.getByText(text).closest('li')
  if (!(item instanceof HTMLElement)) throw new Error(`no row for ${text}`)
  return item
}

async function openMenu(item: HTMLElement, name: string) {
  fireEvent.keyDown(within(item).getByRole('button', { name }), { key: 'Enter' })
  await act(async () => undefined)
}

describe('Models providers', () => {
  afterEach(() => {
    cleanup()
    clearUsageRings()
  })

  it('names a single account by provider and qualifies duplicates', async () => {
    await mount()
    expect(await screen.findByText('Subscription · Claude Pro')).toBeTruthy()
    expect(screen.getByText('Subscription · Claude Max')).toBeTruthy()
    expect(screen.getByText('alex@example.com')).toBeTruthy()
    expect(screen.getByText('team@example.com')).toBeTruthy()
    expect(screen.getByText('API key')).toBeTruthy()
    expect(screen.queryByText('Anthropic backup')).toBeNull()
    expect(within(row('API key')).getByText('Anthropic')).toBeTruthy()
    expect(within(row('Subscription · Claude Pro')).getByText('Claude')).toBeTruthy()
    expect(
      within(row('Subscription · Claude Max')).queryByRole('img', { name: 'No usage reported' }),
    ).toBeNull()
    expect(within(row('Subscription · Claude Max')).getByText('Signed out')).toBeTruthy()
    expect(
      within(row('Subscription · Claude Pro')).queryByRole('img', { name: 'No usage reported' }),
    ).toBeNull()
    expect(within(row('Subscription · Claude Pro')).getByText('Signed in')).toBeTruthy()
    expect(within(row('API key')).queryByRole('img', { name: 'No usage reported' })).toBeNull()
    expect(within(row('API key')).getByText('Unknown')).toBeTruthy()
    const alex = row('alex@example.com')
    expect(within(alex).getByText('42%')).toBeTruthy()
    expect(within(alex).getByRole('img', { name: '42% used' })).toBeTruthy()
    expect(within(row('team@example.com')).getByText('Plan sharing not granted')).toBeTruthy()
    const grok = screen.getByText('Grok').closest('li')
    expect(grok?.querySelector('.models-status')?.getAttribute('title')).toContain('Grok Build')
  })

  it('signs out and signs in again from the row menu', async () => {
    const api = createFakeSubscriptions()
    const signOut = vi.spyOn(api, 'signOut')
    const signIn = vi.spyOn(api, 'signIn')
    await mount(api)
    const alex = () => row('alex@example.com')
    await screen.findByText('alex@example.com')
    await openMenu(alex(), 'ChatGPT · alex@example.com actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    await vi.waitFor(() => {
      expect(within(alex()).getByText('Signed out')).toBeTruthy()
    })
    expect(signOut).toHaveBeenCalled()
    await openMenu(alex(), 'ChatGPT · alex@example.com actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in again' }))
    await vi.waitFor(() => {
      expect(within(alex()).getByText('Signing in…')).toBeTruthy()
    })
    expect(signIn).toHaveBeenCalled()
    const [input] = signIn.mock.calls[0] ?? []
    if (input) await api.cancel(input)
  })

  it('shows ChatGPT and Codex in one card with a step for chats and a step for Workers', async () => {
    await mount()
    const card = await vi.waitFor(() => {
      const found = document.querySelector('.models-plan')
      if (!(found instanceof HTMLElement)) throw new Error('no card')
      return found
    })
    expect(document.querySelectorAll('.models-plan')).toHaveLength(1)
    expect(within(card).getByText('ChatGPT subscription')).toBeTruthy()
    expect(
      within(card).getByText('One subscription, used for chats and for Codex Workers.'),
    ).toBeTruthy()
    expect(within(card).getByText('alex@example.com')).toBeTruthy()
    expect(within(card).getByText('Codex')).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Sign in with ChatGPT' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'Sign in to Codex' })).toBeTruthy()
    expect(card.textContent).not.toMatch(/OpenAI/)
  })

  it('offers Sign in with ChatGPT in the card when only Codex is signed in', async () => {
    const api = createFakeSubscriptions({ codexOnly: true })
    const add = vi.spyOn(api, 'add')
    await mount(api)
    const card = await vi.waitFor(() => {
      const found = document.querySelector('.models-plan')
      if (!(found instanceof HTMLElement)) throw new Error('no card')
      return found
    })
    expect(within(card).getByText('Workers run Codex with this subscription.')).toBeTruthy()
    expect(within(card).getByText('Not signed in')).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Sign in to Codex' })).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Sign in with ChatGPT' }))
    await vi.waitFor(() => expect(add).toHaveBeenCalled())
    expect(add.mock.calls[0]?.[0]).toMatchObject({
      kind: 'chatgpt',
      id: 'chatgpt',
      label: 'ChatGPT',
    })
    await vi.waitFor(() => {
      expect(within(card).getByRole('button', { name: 'Signing in…' })).toHaveProperty(
        'disabled',
        true,
      )
    })
  })

  it('lists one ChatGPT item in Connect and finds it by Codex', async () => {
    await mount()
    await screen.findByRole('button', { name: '+ Connect' })
    fireEvent.click(screen.getByRole('button', { name: '+ Connect' }))
    const dialog = screen.getByRole('dialog', { name: /./ })
    expect(within(dialog).queryByRole('button', { name: 'Codex' })).toBeNull()
    const search = screen.getByRole('textbox', { name: 'Search providers' })
    fireEvent.change(search, { target: { value: 'codex' } })
    expect(within(dialog).getByRole('button', { name: 'ChatGPT' })).toBeTruthy()
  })

  it('searches the connect list and asks an API provider for a key only', async () => {
    await mount()
    await screen.findByRole('button', { name: '+ Connect' })
    fireEvent.click(screen.getByRole('button', { name: '+ Connect' }))
    const search = screen.getByRole('textbox', { name: 'Search providers' })
    fireEvent.change(search, { target: { value: 'copilot' } })
    expect(screen.getByRole('button', { name: 'GitHub Copilot' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull()
    expect(screen.getByRole('button', { name: '+ Add custom provider' })).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Anthropic' }))
    expect(screen.getByLabelText('API key')).toBeTruthy()
    expect(screen.queryByLabelText(/label/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ Add custom provider' }))
    expect(screen.getByLabelText('Base URL')).toBeTruthy()
    expect(screen.getByLabelText('API key')).toBeTruthy()
    expect(screen.queryByLabelText(/label/i)).toBeNull()
  })
})
