// @vitest-environment jsdom
import { generateKeyPairSync, sign } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { SubscriptionsApi } from '../../shared/subscriptions'
import {
  createServerAccountsService,
  maruServerAccountSource,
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
        modelAccounts: null,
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
