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
    expect(screen.getByText('Subscription · alex@example.com')).toBeTruthy()
    expect(screen.getByText('Subscription · team@example.com')).toBeTruthy()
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
    const alex = row('Subscription · alex@example.com')
    expect(within(alex).getByText('42%')).toBeTruthy()
    expect(within(alex).getByRole('img', { name: '42% used' })).toBeTruthy()
    expect(
      within(row('Subscription · team@example.com')).getByText('Plan sharing not granted'),
    ).toBeTruthy()
    const grok = screen.getByText('Grok Build').closest('li')
    expect(grok?.querySelector('.models-status')?.getAttribute('title')).toContain('Grok Build')
  })

  it('signs out and signs in again from the row menu', async () => {
    const api = createFakeSubscriptions()
    const signOut = vi.spyOn(api, 'signOut')
    const signIn = vi.spyOn(api, 'signIn')
    await mount(api)
    const alex = () => row('Subscription · alex@example.com')
    await screen.findByText('Subscription · alex@example.com')
    await openMenu(alex(), 'ChatGPT actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    await vi.waitFor(() => {
      expect(within(alex()).getByText('Signed out')).toBeTruthy()
    })
    expect(signOut).toHaveBeenCalled()
    await openMenu(alex(), 'ChatGPT actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in again' }))
    await vi.waitFor(() => {
      expect(within(alex()).getByText('Signing in…')).toBeTruthy()
    })
    expect(signIn).toHaveBeenCalled()
    const [input] = signIn.mock.calls[0] ?? []
    if (input) await api.cancel(input)
  })

  it('guides a missing Claude Code install, then installs and continues the sign-in from the same row', async () => {
    const api = createFakeSubscriptions({ signIn: 'not-installed' })
    const signIn = vi.spyOn(api, 'signIn')
    await mount(api)
    const claude = () => row('Subscription · Claude Pro')
    await screen.findByText('Subscription · Claude Pro')
    await openMenu(claude(), 'Claude actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    await vi.waitFor(() => expect(within(claude()).getByText('Signed out')).toBeTruthy())
    await openMenu(claude(), 'Claude actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in again' }))
    await vi.waitFor(() => expect(within(claude()).getByText(/isn't installed on/)).toBeTruthy())
    expect(claude().querySelector('.models-signin-message')?.textContent).toMatch(
      /^Claude Code isn't installed on .+\.$/,
    )
    expect(
      within(claude())
        .getByText(/\/opt\/homebrew\/bin/)
        .closest('details'),
    ).not.toBeNull()
    expect(within(claude()).getByText('Details').closest('details')?.textContent).toContain(
      '~/.local/bin/claude',
    )
    expect(
      within(claude()).getByText('curl -fsSL https://claude.ai/install.sh | bash'),
    ).toBeTruthy()
    expect(within(claude()).getByRole('button', { name: 'Copy command' })).toBeTruthy()
    fireEvent.click(within(claude()).getByRole('button', { name: 'Install' }))
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(2))
    expect(signIn.mock.calls[1]?.[0]).toMatchObject({ intent: 'install' })
    await api.cancel(signIn.mock.calls[1]?.[0] ?? { serverId: '', accountId: '' })
  })

  it('renames a Claude subscription from the row menu', async () => {
    const api = createFakeSubscriptions()
    const rename = vi.spyOn(api, 'rename')
    await mount(api)
    await screen.findByText('Subscription · Claude Pro')
    await openMenu(row('Subscription · Claude Pro'), 'Claude actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const input = await screen.findByRole('textbox', { name: 'Rename Claude' })
    fireEvent.change(input, { target: { value: '  Work plan  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Subscription · Work plan')).toBeTruthy()
    expect(rename).toHaveBeenCalledWith(expect.objectContaining({ label: 'Work plan' }))
    expect(screen.queryByRole('textbox', { name: 'Rename Claude' })).toBeNull()
  })

  it('shows a ChatGPT account as a subscription row like the Claude row, with no Codex row', async () => {
    await mount(createFakeSubscriptions({ set: 'chatgpt-single' }))
    const chatgpt = row((await screen.findByText('ChatGPT')).textContent ?? 'ChatGPT')
    const claude = row('Claude')
    for (const item of [chatgpt, claude]) {
      expect(item.className).toBe('models-row')
      expect(within(item).getByText('Subscription')).toBeTruthy()
      expect(within(item).getByText('Signed in')).toBeTruthy()
      expect(item.querySelector('.models-status')).toBeTruthy()
    }
    expect(within(chatgpt).getByRole('button', { name: 'ChatGPT actions' })).toBeTruthy()
    expect(within(claude).getByRole('button', { name: 'Claude actions' })).toBeTruthy()
    expect(chatgpt.textContent).not.toMatch(/OpenAI|Codex|Step|Workers/)
    expect(screen.queryByText('Codex')).toBeNull()
    expect(document.querySelectorAll('.models-row')).toHaveLength(2)
  })

  it('keeps Codex out of Models and Connect, and signs in with ChatGPT from Connect', async () => {
    const api = createFakeSubscriptions({ set: 'codex-only' })
    const add = vi.spyOn(api, 'add')
    await mount(api)
    await screen.findByText('Claude')
    expect(screen.queryByText('Codex')).toBeNull()
    expect(screen.queryByText('ChatGPT')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ Connect' }))
    const search = screen.getByRole('textbox', { name: 'Search providers' })
    fireEvent.change(search, { target: { value: 'codex' } })
    expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull()
    fireEvent.change(search, { target: { value: '' } })
    expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'ChatGPT' }))
    await vi.waitFor(() => expect(add).toHaveBeenCalled())
    expect(add.mock.calls[0]?.[0]).toMatchObject({ kind: 'chatgpt', label: 'ChatGPT' })
  })

  it('shows why a ChatGPT sign-in failed on its own row and offers to sign in again', async () => {
    const api = createFakeSubscriptions({ set: 'codex-only', signIn: 'chatgpt-failed' })
    const add = vi.spyOn(api, 'add')
    await mount(api)
    await screen.findByText('Claude')
    fireEvent.click(screen.getByRole('button', { name: '+ Connect' }))
    fireEvent.click(screen.getByRole('button', { name: 'ChatGPT' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'ChatGPT refused to finish the sign-in. Details: HTTP 400 · invalid_grant · the code was already used · the token request was rejected',
    )
    expect(screen.queryByRole('dialog', { name: 'Connect a provider' })).toBeNull()
    const failed = row('ChatGPT sign-in failed')
    expect(failed.dataset.meter).toBe('failed')
    expect(within(failed).getByText('ChatGPT subscription')).toBeTruthy()
    fireEvent.click(within(failed).getByRole('button', { name: 'Sign in again' }))
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(2))
    expect(add.mock.calls[1]?.[0]).toEqual(add.mock.calls[0]?.[0])
  })

  it('says a free ChatGPT plan cannot be shared and names the next step', async () => {
    const api = createFakeSubscriptions({ set: 'codex-only', signIn: 'chatgpt-plan' })
    await mount(api)
    await screen.findByText('Claude')
    fireEvent.click(screen.getByRole('button', { name: '+ Connect' }))
    fireEvent.click(screen.getByRole('button', { name: 'ChatGPT' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      "Your ChatGPT plan can't be shared with other apps. Sign in with a Plus or Pro plan, or add an OpenAI API key. Details: HTTP 400 · invalid_grant · the ChatGPT plan cannot be shared",
    )
  })

  it('shows a ChatGPT sign-in failure under the account row', async () => {
    await mount(createFakeSubscriptions({ signIn: 'chatgpt-failed' }))
    const alerts = await screen.findAllByRole('alert')
    expect(alerts.map((alert) => alert.textContent)).toContain(
      'Maru could not check the sign-in proof from ChatGPT. Details: the ID token audience is not valid',
    )
    const listed = alerts.find((alert) => alert.textContent?.includes('sign-in proof'))
    expect(
      listed?.closest('li')?.querySelector('.models-row, [aria-label="ChatGPT actions"]'),
    ).toBeTruthy()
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
