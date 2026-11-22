// @vitest-environment jsdom
import { generateKeyPairSync, sign } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { Account } from '@chaeyn/maru-protocol'
import type { ChatGptCredential } from '@chaeyn/maru-sign-in'
import type { SubscriptionsApi } from '../../shared/subscriptions'
import {
  createServerAccountsService,
  maruServerAccountSource,
  type ChatGptSignIn,
  type ServerAccountsService,
} from '../../main/server/accounts'
import { createServerControls, withServerChains } from '../../main/server/controls'
import { FakeMaruServer, SONNET, testApiAccount } from '../../main/server/fake-server'
import { createMaruServerService, type MaruServerService } from '../../main/server/service'
import { AssistantContext } from './context'
import { ModelFallbackSettings } from './ModelFallbackSettings'
import { createAssistantStore } from './store'
import { SubscriptionsSettings } from './SubscriptionsSettings'
import { UiProvider } from './ui'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  cleanup()
  for (const step of cleanups.splice(0).reverse()) await step()
})

function identity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' })
  return {
    publicKey: String(jwk.x),
    sign: (text: string) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url'),
  }
}

const GPT = { ...SONNET, id: 'gpt-5', label: 'GPT-5', efforts: [] }

async function startServer() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  return server
}

async function pair(server: FakeMaruServer): Promise<MaruServerService> {
  let text: string | null = null
  const connection = createMaruServerService({
    file: { read: () => text, write: (next) => (text = next) },
    identity: identity(),
    headers: () => undefined,
    fetch: (url, init) => fetch(url, init),
    deviceName: 'Maru (desktop)',
    log: () => undefined,
    client: { delay: () => 5 },
  })
  cleanups.push(() => connection.stop())
  const paired = await connection.pair({ url: server.url, code: server.issueCode() })
  expect(paired.ok).toBe(true)
  await vi.waitFor(() => expect(connection.roster().bots).toHaveLength(1))
  return connection
}

function subscriptionsApi(service: ServerAccountsService): SubscriptionsApi {
  return {
    snapshot: async () => service.snapshot(),
    onChange: (listener) => service.onChange(listener),
    signIn: (input) => service.signIn(input),
    signOut: (input) => service.signOut(input),
    test: (input) => service.test(input),
    add: (input) => service.add(input),
    cancel: (input) => service.cancel(input),
    submitCode: (input) => service.submitCode(input),
    check: (input) => service.check(input),
  }
}

function mount(
  children: React.ReactNode,
  api: Partial<AssistantApi>,
  subscriptions?: SubscriptionsApi,
) {
  const host = document.createElement('div')
  document.body.append(host)
  render(
    <AssistantContext.Provider
      value={{
        store: createAssistantStore(api as AssistantApi),
        platform: 'darwin',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        workspaceLayout: null,
        ...(subscriptions ? { subscriptions } : {}),
      }}
    >
      <UiProvider container={host}>{children}</UiProvider>
    </AssistantContext.Provider>,
    { container: host },
  )
  return within(host)
}

async function pick(view: ReturnType<typeof within>, name: RegExp, item: RegExp) {
  const trigger = await view.findByRole('button', { name })
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  })
  const option = await screen.findByRole('menuitemradio', { name: item })
  await act(async () => {
    fireEvent.click(option)
  })
}

describe('Settings → Account on Maru Server', () => {
  it('adds, tests, and removes an API-key account', async () => {
    const server = await startServer()
    const connection = await pair(server)
    const accounts = createServerAccountsService({
      sources: [maruServerAccountSource(connection)],
      platform: 'darwin',
    })
    cleanups.push(() => accounts.stop())
    const view = mount(<SubscriptionsSettings />, {}, subscriptionsApi(accounts))

    const [add] = await view.findAllByRole('button', { name: 'Add subscription' })
    if (!add) throw new Error('no Add subscription button')
    fireEvent.click(add)
    fireEvent.change(view.getByRole('textbox', { name: 'Subscription label' }), {
      target: { value: 'Work key' },
    })
    fireEvent.change(view.getByLabelText('Subscription API key'), {
      target: { value: 'sk-test-not-a-real-key' },
    })
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Save' }))
    })

    await vi.waitFor(() =>
      expect(server.accounts().map((account) => account.label)).toEqual(['Work key']),
    )
    const added = server.requests.find((request) => request.method === 'account.add')
    expect(added?.params).toMatchObject({
      kind: 'api-key',
      label: 'Work key',
      provider: 'anthropic',
    })
    const card = (await view.findByText('Work key')).closest('.subscription-account-card')
    if (!(card instanceof HTMLElement)) throw new Error('no card')

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Test' }))
    })
    expect(await within(card).findByText('Account is ready.')).toBeTruthy()
    expect(server.accounts()[0]?.status).toBe('ok')

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Remove' }))
    })
    await vi.waitFor(() => expect(server.accounts()).toEqual([]))
    expect(await view.findByText(/No connected subscriptions yet/)).toBeTruthy()
    expect(
      server.requests
        .filter((request) => request.method === 'account.remove')
        .map((request) => request.params),
    ).toEqual([{ id: expect.any(String) as string, key: expect.any(String) as string }])
  })

  it('saves a server bot’s model fallbacks through bot.update', async () => {
    const server = await startServer()
    server.setAccount(testApiAccount('work', 'Work key'))
    server.setAccount(testApiAccount('home', 'Home key'))
    server.setModelList({
      state: 'fresh',
      account: 'work',
      models: [SONNET],
      builtIn: false,
      fetchedAt: null,
    })
    server.setModelList({
      state: 'fresh',
      account: 'home',
      models: [GPT],
      builtIn: false,
      fetchedAt: null,
    })
    const connection = await pair(server)
    const controls = createServerControls({
      call: (method, params) => connection.call(method, params),
      roster: () => connection.roster(),
    })
    const view = mount(<ModelFallbackSettings />, {
      modelChains: async () =>
        withServerChains({ ok: false, error: 'The Gateway is not connected.' }, controls.chains()),
      saveModelChain: (input) => controls.saveChain(input),
      controls: (target) => controls.controls(target),
    })

    expect(await view.findByText('No model yet. Pick one so this bot can answer.')).toBeTruthy()
    expect(view.getByText('The Gateway is not connected.')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Edit fallbacks for Scout' }))
    await pick(view, /^Primary model for Scout: Pick a model$/, /^Claude Sonnet · Work key/)
    await pick(view, /^Add a fallback for Scout/, /^GPT-5 · Home key/)
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Save' }))
    })

    expect(await view.findByText('work/claude-sonnet → home/gpt-5')).toBeTruthy()
    expect(server.bots()[0]?.chain).toEqual([
      { account: 'work', model: 'claude-sonnet' },
      { account: 'home', model: 'gpt-5' },
    ])
    const update = server.requests.findLast((request) => request.method === 'bot.update')
    expect(update?.params).toEqual({
      id: 'scout',
      key: expect.any(String) as string,
      chain: [
        { account: 'work', model: 'claude-sonnet' },
        { account: 'home', model: 'gpt-5' },
      ],
    })
  })

  it('keeps the editor open with the server’s refusal', async () => {
    const server = await startServer()
    server.setAccount(testApiAccount('work', 'Work key'))
    server.setModelList({
      state: 'fresh',
      account: 'work',
      models: [SONNET],
      builtIn: false,
      fetchedAt: null,
    })
    const connection = await pair(server)
    const controls = createServerControls({
      call: (method, params) => connection.call(method, params),
      roster: () => connection.roster(),
    })
    const view = mount(<ModelFallbackSettings />, {
      modelChains: async () =>
        withServerChains(
          { ok: true, chains: [], readOnlyReason: 'Needs operator.admin.' },
          controls.chains(),
        ),
      saveModelChain: (input) => controls.saveChain(input),
      controls: (target) => controls.controls(target),
    })

    fireEvent.click(await view.findByRole('button', { name: 'Edit fallbacks for Scout' }))
    await pick(view, /^Primary model for Scout: Pick a model$/, /^Claude Sonnet/)
    server.failNext = 'bot.update'
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Save' }))
    })
    expect((await view.findByRole('alert')).textContent).toContain(
      'Couldn’t save: bot.update failed',
    )
    expect(server.bots()[0]?.chain).toEqual([])
  })
})

const CREDENTIAL: ChatGptCredential = {
  clientId: 'oaiapp_testclient0001',
  subject: 'subject-synthetic-0001',
  accessToken: 'test-access-token-canary',
  refreshToken: 'test-refresh-token-canary',
  expiresAt: '2026-11-22T12:00:00.000Z',
  scopes: ['openid', 'offline_access', 'chatgpt.tokens.use.direct'],
  idToken: 'test-id-token-canary',
  idTokenIat: 1_700_000_000,
}

function chatgpt(
  id: string,
  label: string,
  status: Extract<Account, { kind: 'chatgpt' }>['status'],
  error: string | null = null,
): Account {
  return { kind: 'chatgpt', id, label, status, skipUntil: null, error, clientId: 'oaiapp_issued' }
}

function claude(
  id: string,
  label: string,
  status: Extract<Account, { kind: 'subscription' }>['status'],
): Account {
  return { kind: 'subscription', id, label, engine: 'claude', status, skipUntil: null, error: null }
}

function browserSignIn() {
  const calls: { clientId?: string; signal: AbortSignal }[] = []
  let finish: (credential: ChatGptCredential) => void = () => undefined
  let fail: (error: Error) => void = () => undefined
  const signIn: ChatGptSignIn = (input) => {
    calls.push(input)
    return new Promise<ChatGptCredential>((resolve, reject) => {
      finish = resolve
      fail = reject
      input.signal.addEventListener('abort', () =>
        reject(new Error('the sign-in callback was cancelled')),
      )
    })
  }
  return {
    signIn,
    calls,
    finish: (credential = CREDENTIAL) => finish(credential),
    fail: (error: Error) => fail(error),
  }
}

async function settings(
  server: FakeMaruServer,
  options: {
    chatgptSignIn?: ChatGptSignIn
    url?: string
  } = {},
) {
  const connection = await pair(server)
  const source = maruServerAccountSource(connection)
  const openUrl = vi.fn(async (_url: string) => undefined)
  const accounts = createServerAccountsService({
    sources: [options.url ? { ...source, url: () => options.url ?? null } : source],
    platform: 'darwin',
    ...(options.chatgptSignIn ? { chatgptSignIn: options.chatgptSignIn } : {}),
    openUrl,
  })
  cleanups.push(() => accounts.stop())
  const view = mount(<SubscriptionsSettings />, {}, subscriptionsApi(accounts))
  return { view, accounts, openUrl }
}

async function cardOf(view: ReturnType<typeof within>, label: string): Promise<HTMLElement> {
  const title = await view.findByText(label, { selector: '.settings-row-label' })
  const card = title.closest('.subscription-account-card')
  if (!(card instanceof HTMLElement)) throw new Error(`no card for ${label}`)
  return card
}

const addsSent = (server: FakeMaruServer) =>
  server.requests.flatMap((request) =>
    request.method === 'account.add' ? [request.params as Record<string, unknown>] : [],
  )

describe('subscription accounts in Settings → Account', () => {
  it('shows every ChatGPT state the server reports', async () => {
    const server = await startServer()
    server.setAccount(chatgpt('shared', 'Shared plan', 'signed-in'))
    server.setAccount(chatgpt('unshared', 'Unshared plan', 'plan-sharing-not-granted'))
    server.setAccount(chatgpt('expired', 'Expired plan', 'needs-sign-in', 'refresh_token_expired'))
    server.setAccount(chatgpt('limited', 'Limited plan', 'usage-limit-reached'))
    server.setAccount(chatgpt('out', 'Signed-out plan', 'signed-out'))
    server.setAccount(testApiAccount('backup', 'Backup key'))
    const { view } = await settings(server)

    const shared = await cardOf(view, 'Shared plan')
    expect(within(shared).getByText('· Plan shared')).toBeTruthy()
    expect(within(shared).getByRole('button', { name: 'Sign out' })).toBeTruthy()
    const usage = within(shared).getByRole('link', { name: /^Usage on ChatGPT/ })
    expect(usage.getAttribute('href')).toBe('https://chatgpt.com/#settings/Usage')
    expect(usage.getAttribute('target')).toBe('_blank')

    const unshared = await cardOf(view, 'Unshared plan')
    expect(within(unshared).getAllByText('Plan sharing not granted').length).toBeGreaterThan(0)
    expect(
      within(unshared).getByText(
        'Sign in again and allow Maru to use your plan, or add an API key.',
      ),
    ).toBeTruthy()
    expect(within(unshared).getByRole('button', { name: 'Sign in' })).toBeTruthy()

    const expired = await cardOf(view, 'Expired plan')
    expect(within(expired).getAllByText('Needs sign-in').length).toBeGreaterThan(0)
    expect(within(expired).getByText('· refresh_token_expired')).toBeTruthy()
    expect(within(expired).getByRole('button', { name: 'Sign in' })).toBeTruthy()

    const limited = await cardOf(view, 'Limited plan')
    expect(within(limited).getAllByText('Usage limit reached').length).toBeGreaterThan(0)
    expect(within(limited).getByRole('link', { name: /^Usage on ChatGPT/ })).toBeTruthy()
    expect(within(limited).getByRole('button', { name: 'Sign out' })).toBeTruthy()

    const out = await cardOf(view, 'Signed-out plan')
    expect(within(out).getAllByText('Signed out').length).toBeGreaterThan(0)
    expect(within(out).queryByRole('link', { name: /^Usage/ })).toBeNull()
    expect(within(out).getByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(view.queryByRole('note')).toBeNull()
  })

  it('signs in to ChatGPT here: signing in, then signed in with the plan shared', async () => {
    const server = await startServer()
    server.setAccount(chatgpt('plan', 'Personal', 'signed-out'))
    const browser = browserSignIn()
    const { view } = await settings(server, { chatgptSignIn: browser.signIn })

    const card = await cardOf(view, 'Personal')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    expect((await within(card).findAllByText('Signing in…')).length).toBeGreaterThan(0)
    expect(within(card).getByText('· Finish in your browser')).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(browser.calls.map((call) => call.clientId)).toEqual(['oaiapp_issued'])

    await act(async () => browser.finish())
    expect(
      await within(card).findByText('Signed in. Your plan is shared with Maru Server.'),
    ).toBeTruthy()
    expect(await within(card).findByText('· Plan shared')).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Sign out' })).toBeTruthy()
    expect(addsSent(server)).toEqual([
      {
        kind: 'chatgpt',
        id: 'plan',
        label: 'Personal',
        clientId: CREDENTIAL.clientId,
        accessToken: CREDENTIAL.accessToken,
        refreshToken: CREDENTIAL.refreshToken,
        expiresAt: CREDENTIAL.expiresAt,
        scopes: [...CREDENTIAL.scopes],
        idToken: CREDENTIAL.idToken,
      },
    ])
    expect(document.body.textContent).not.toContain(CREDENTIAL.accessToken)

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign out' }))
    })
    expect(await within(card).findByText('Signed out.')).toBeTruthy()
    expect(server.accounts()[0]?.status).toBe('signed-out')
  })

  it('cancels a ChatGPT sign-in and shows why a sign-in failed', async () => {
    const server = await startServer()
    server.setAccount(chatgpt('plan', 'Personal', 'signed-out'))
    const browser = browserSignIn()
    const { view } = await settings(server, { chatgptSignIn: browser.signIn })
    const card = await cardOf(view, 'Personal')

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    const cancel = await within(card).findByRole('button', { name: 'Cancel' })
    await act(async () => {
      fireEvent.click(cancel)
    })
    expect(await within(card).findByText('Sign-in cancelled.')).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Sign in' })).toBeTruthy()

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    await within(card).findAllByText('Signing in…')
    await act(async () =>
      browser.fail(
        Object.assign(new Error('the plan was not shared'), {
          name: 'ChatGptSignInError',
          code: 'scope',
        }),
      ),
    )
    expect(
      await within(card).findByText(
        'Plan sharing was not granted. Sign in again and allow Maru to use your plan, or add an API key.',
      ),
    ).toBeTruthy()
    expect(addsSent(server)).toEqual([])
  })

  it('adds a ChatGPT subscription with Sign in with ChatGPT', async () => {
    const server = await startServer()
    const browser = browserSignIn()
    const { view } = await settings(server, { chatgptSignIn: browser.signIn })

    const [add] = await view.findAllByRole('button', { name: 'Add subscription' })
    if (!add) throw new Error('no Add subscription button')
    fireEvent.click(add)
    await pick(view, /^Subscription kind/, /^ChatGPT subscription/)
    fireEvent.change(view.getByRole('textbox', { name: 'Subscription label' }), {
      target: { value: 'Personal' },
    })
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Sign in with ChatGPT' }))
    })
    expect(await view.findByText('Waiting for the browser…')).toBeTruthy()
    expect(browser.calls.map((call) => call.clientId)).toEqual([undefined])

    await act(async () => browser.finish())
    const card = await cardOf(view, 'Personal')
    expect(await within(card).findByText('· Plan shared')).toBeTruthy()
    expect(addsSent(server)[0]).toMatchObject({
      kind: 'chatgpt',
      id: 'chatgpt-personal',
      label: 'Personal',
    })
    expect(await view.findByRole('note')).toBeTruthy()
  })

  it('shows the Claude Code sign-in states the server reports', async () => {
    const server = await startServer()
    server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
    server.setAccount(claude('max', 'Claude Max', 'signed-in'))
    server.setAccount(claude('team', 'Claude Team', 'needs-sign-in'))
    const { view } = await settings(server)

    const max = await cardOf(view, 'Claude Max')
    expect(within(max).getAllByText('Signed in').length).toBeGreaterThan(0)
    expect(within(max).getByRole('button', { name: 'Sign out' })).toBeTruthy()
    const team = await cardOf(view, 'Claude Team')
    expect(within(team).getAllByText('Needs sign-in').length).toBeGreaterThan(0)
    const pro = await cardOf(view, 'Claude Pro')
    expect(within(pro).getAllByText('Signed out').length).toBeGreaterThan(0)
  })

  it.each([
    { where: 'on this computer', url: undefined, device: 'This Mac' },
    { where: 'on a remote device', url: 'wss://gpu.example.test', device: 'gpu.example.test' },
  ])(
    'signs in a Claude subscription $where with the code from the browser and shows it with no refresh',
    async ({ url, device }) => {
      const server = await startServer()
      server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
      const { view, openUrl } = await settings(server, url ? { url } : {})
      const card = await cardOf(view, 'Claude Pro')

      await act(async () => {
        fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
      })
      const signInUrl = 'https://claude.ai/oauth/authorize?code=true&client_id=fake&state=pro'
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(signInUrl))
      expect(within(card).getAllByText('Signing in…').length).toBeGreaterThan(0)
      expect(
        within(card).getByText('Sign in to Claude in your browser, then paste the code it shows.'),
      ).toBeTruthy()
      expect(
        within(card).getByRole('link', { name: 'Open sign-in page' }).getAttribute('href'),
      ).toBe(signInUrl)
      expect(server.requests.map((request) => request.method)).toContain('account.signIn')

      const input = within(card).getByLabelText(`Sign-in code for ${device}`)
      fireEvent.change(input, { target: { value: '  good-code#fake-state  ' } })
      await act(async () => {
        fireEvent.click(within(card).getByRole('button', { name: 'Submit code' }))
      })

      expect(await within(card).findByText('Signed in to Claude Code.')).toBeTruthy()
      expect(within(card).getAllByText('Signed in').length).toBeGreaterThan(0)
      expect(within(card).getByRole('button', { name: 'Sign out' })).toBeTruthy()
      expect(within(card).queryByLabelText(`Sign-in code for ${device}`)).toBeNull()
      const sent = server.requests.find((request) => request.method === 'account.signIn.code')
      expect(sent?.params).toEqual({ id: 'pro', code: 'good-code#fake-state' })
      expect(server.requests.some((request) => request.method === 'terminal.open')).toBe(false)
    },
  )

  it('shows a rejected code in the words Claude Code used and offers Sign in again', async () => {
    const server = await startServer()
    server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
    const { view } = await settings(server)
    const card = await cardOf(view, 'Claude Pro')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    fireEvent.change(await within(card).findByLabelText('Sign-in code for This Mac'), {
      target: { value: 'stale-code#old-state' },
    })
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Submit code' }))
    })
    expect(
      await within(card).findByText(
        "Couldn't log in: That code wasn't accepted. Select Sign in to try again.",
      ),
    ).toBeTruthy()
    expect(within(card).getAllByText('Signed out').length).toBeGreaterThan(0)
    expect(within(card).getByRole('button', { name: 'Sign in' })).toBeTruthy()
  })

  it('refuses text that is not a sign-in code without calling the server', async () => {
    const server = await startServer()
    server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
    const { view } = await settings(server)
    const card = await cardOf(view, 'Claude Pro')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    fireEvent.change(await within(card).findByLabelText('Sign-in code for This Mac'), {
      target: { value: 'not a code; rm -rf ~' },
    })
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Submit code' }))
    })
    expect(
      await within(card).findByText(
        'That does not look like a sign-in code. Copy the whole code from the browser.',
      ),
    ).toBeTruthy()
    expect(server.requests.some((request) => request.method === 'account.signIn.code')).toBe(false)
  })

  it('cancels an open Claude sign-in on the server', async () => {
    const server = await startServer()
    server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
    const { view } = await settings(server)
    const card = await cardOf(view, 'Claude Pro')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    await within(card).findByLabelText('Sign-in code for This Mac')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }))
    })
    await vi.waitFor(() =>
      expect(within(card).queryByLabelText('Sign-in code for This Mac')).toBeNull(),
    )
    expect(server.requests.some((request) => request.method === 'account.signIn.cancel')).toBe(true)
    expect(server.claudeSignIns.size).toBe(0)
  })

  it('checks again when Claude Code was signed in another way', async () => {
    const server = await startServer()
    server.setAccount(claude('pro', 'Claude Pro', 'signed-out'))
    const { view } = await settings(server)
    const card = await cardOf(view, 'Claude Pro')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Sign in' }))
    })
    const check = await within(card).findByRole('button', { name: 'Check again' })
    await act(async () => {
      fireEvent.click(check)
    })
    expect(await within(card).findByText('Claude Code is not signed in yet.')).toBeTruthy()

    server.setAccount(claude('pro', 'Claude Pro', 'needs-sign-in'))
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Check again' }))
    })
    expect(await within(card).findByText('Signed in to Claude Code.')).toBeTruthy()
    expect(within(card).getAllByText('Signed in').length).toBeGreaterThan(0)
  })

  it('advises a second account behind a subscription until one is added', async () => {
    const server = await startServer()
    server.setAccount(chatgpt('plan', 'Personal', 'signed-in'))
    const { view } = await settings(server)

    const note = await view.findByRole('note')
    expect(note.textContent).toContain('Add a second account behind each subscription')
    fireEvent.click(within(note).getByRole('button', { name: 'Add an API key' }))
    expect(view.getByLabelText('Subscription API key')).toBeTruthy()

    server.setAccount(testApiAccount('backup', 'Backup key'))
    await cardOf(view, 'Backup key')
    await vi.waitFor(() => expect(view.queryByRole('note')).toBeNull())
  })
})
