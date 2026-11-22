// @vitest-environment jsdom
import { generateKeyPairSync, sign } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { PatchResult } from '../../shared/session-settings'
import { createServerControls, type ServerControls } from '../../main/server/controls'
import { FakeMaruServer, SONNET, testApiAccount } from '../../main/server/fake-server'
import { createMaruServerService } from '../../main/server/service'
import { ModelControls, PermissionControl } from './ChatControls'
import type { BotConnection } from './connection'
import { AssistantContext } from './context'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'
import { useChatControls } from './useChatControls'

const KEY = 'agent:scout:main'
const LIVE: BotConnection = {
  connected: true,
  status: { kind: 'connected' },
}

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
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

async function startServer() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  server.setAccount(testApiAccount('work', 'Work key'))
  server.setModelList({
    state: 'fresh',
    account: 'work',
    models: [SONNET],
    builtIn: false,
    fetchedAt: '2026-01-02T03:04:05.000Z',
  })
  return server
}

async function openDevice(server: FakeMaruServer): Promise<ServerControls> {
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
  return createServerControls({
    call: (method, params) => connection.call(method, params),
    roster: () => connection.roster(),
  })
}

function Controls({ link }: { link: BotConnection }) {
  const model = useChatControls('scout', KEY, link)
  return (
    <>
      <PermissionControl model={model} agentName="Scout" />
      <ModelControls model={model} />
      {model.error && <p role="alert">{model.error}</p>}
    </>
  )
}

function openWindow(api: Partial<AssistantApi>, link: BotConnection = LIVE) {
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
      }}
    >
      <UiProvider container={host}>
        <Controls link={link} />
      </UiProvider>
    </AssistantContext.Provider>,
    { container: host },
  )
  return within(host)
}

function windowApi(controls: ServerControls): Partial<AssistantApi> {
  return {
    controls: (target) => controls.controls(target),
    patchSession: (sessionKey, patch) => controls.patch(sessionKey, patch),
  }
}

async function openMenu(view: ReturnType<typeof within>, name: RegExp) {
  const trigger = await view.findByRole('button', { name })
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  })
  return screen.findByRole('menu')
}

async function pick(view: ReturnType<typeof within>, name: RegExp, item: string) {
  await openMenu(view, name)
  const option = await screen.findByRole('menuitemradio', { name: new RegExp(`^${item}`) })
  await act(async () => {
    fireEvent.click(option)
  })
}

const settingsSent = (server: FakeMaruServer) =>
  server.requests.flatMap((request) =>
    request.method === 'conversation.settings' ? [request.params] : [],
  )

describe('composer controls for a Maru Server bot', () => {
  it('lists the models of each account kind under its own heading', async () => {
    const server = await startServer()
    server.setAccount({
      kind: 'chatgpt',
      id: 'plan',
      label: 'Personal',
      status: 'signed-in',
      skipUntil: null,
      error: null,
      clientId: 'oaiapp_test',
    })
    server.setAccount({
      kind: 'subscription',
      id: 'claude',
      label: 'Claude Pro',
      engine: 'claude',
      status: 'signed-out',
      skipUntil: null,
      error: null,
    })
    const model = (id: string, label: string) => ({ ...SONNET, id, label, efforts: [] })
    server.setModelList({
      state: 'fresh',
      account: 'plan',
      models: [model('gpt-5', 'GPT-5')],
      builtIn: true,
      fetchedAt: null,
    })
    server.setModelList({
      state: 'fresh',
      account: 'claude',
      models: [model('claude-opus', 'Claude Opus')],
      builtIn: false,
      fetchedAt: null,
    })
    const view = openWindow(windowApi(await openDevice(server)))

    const menu = await openMenu(view, /^Model: Default/)
    const order = [...menu.querySelectorAll('.menu-group-label, .menu-item-title')].map(
      (node) => node.textContent,
    )
    expect(order).toEqual([
      'Default',
      'ChatGPT plan · Personal',
      'GPT-5',
      'Claude subscription · Claude Pro',
      'Claude Opus',
      'Anthropic API key · Work key',
      'Claude Sonnet',
    ])
    const opus = within(menu).getByRole('menuitemradio', {
      name: 'Claude Opus, Claude subscription · Claude Pro',
    })
    expect(opus.getAttribute('aria-disabled')).toBe('true')
    expect(opus.textContent).toContain('Claude Pro: signed out')
    await act(async () => {
      fireEvent.click(
        within(menu).getByRole('menuitemradio', { name: 'GPT-5, ChatGPT plan · Personal' }),
      )
    })
    await vi.waitFor(() =>
      expect(settingsSent(server).at(-1)).toMatchObject({
        model: { account: 'plan', model: 'gpt-5' },
      }),
    )
  })

  it('switches the chat’s model and shows Switching while the server answers', async () => {
    const server = await startServer()
    const controls = await openDevice(server)
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const view = openWindow({
      ...windowApi(controls),
      patchSession: async (sessionKey, patch) => {
        await held
        return controls.patch(sessionKey, patch)
      },
    })

    await pick(view, /^Model: Default/, 'Claude Sonnet')

    expect(
      await view.findByRole('button', { name: 'Model: Claude Sonnet. Switching model…' }),
    ).toBeTruthy()
    await act(async () => release())
    expect(await view.findByRole('button', { name: 'Model: Claude Sonnet' })).toBeTruthy()
    expect(settingsSent(server)).toEqual([
      {
        conversation: 'scout-main',
        key: expect.any(String) as string,
        model: { account: 'work', model: 'claude-sonnet' },
      },
    ])

    await pick(view, /^Reasoning effort/, 'High')
    expect(await view.findByRole('button', { name: 'Reasoning effort: High' })).toBeTruthy()
    expect(server.conversation('scout-main').effort).toBe('high')
  })

  it('shows a failed list with Retry, which refreshes the list on the server', async () => {
    const server = await startServer()
    server.setModelList({
      state: 'failed',
      account: 'work',
      models: [],
      builtIn: false,
      fetchedAt: null,
      error: 'HTTP 401',
    })
    server.onModelRefresh = () =>
      server.setModelList({
        state: 'fresh',
        account: 'work',
        models: [SONNET],
        builtIn: false,
        fetchedAt: '2026-01-02T03:05:00.000Z',
      })
    const view = openWindow(windowApi(await openDevice(server)))

    const menu = await openMenu(view, /^Model: Default/)
    expect(within(menu).getByRole('status').textContent).toBe(
      'Couldn’t load models. Work key: HTTP 401',
    )
    expect(within(menu).queryByRole('menuitemradio', { name: /Claude Sonnet/ })).toBeNull()
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Retry' }))
    })

    await vi.waitFor(() =>
      expect(server.requests.some((request) => request.method === 'model.refresh')).toBe(true),
    )
    const again = await openMenu(view, /^Model: Default/)
    expect(await within(again).findByRole('menuitemradio', { name: /^Claude Sonnet/ })).toBeTruthy()
    expect(within(again).queryByRole('status')).toBeNull()
  })

  it('keeps a stale list usable and says it may be out of date', async () => {
    const server = await startServer()
    server.setModelList({
      state: 'stale',
      account: 'work',
      models: [SONNET],
      builtIn: false,
      fetchedAt: '2026-01-02T03:04:05.000Z',
      reason: 'the provider did not answer',
    })
    const view = openWindow(windowApi(await openDevice(server)))

    const menu = await openMenu(view, /^Model: Default/)
    expect(within(menu).getByRole('status').textContent).toBe(
      'Work key may be out of date: the provider did not answer',
    )
    expect(within(menu).getByRole('menuitem', { name: 'Retry' })).toBeTruthy()
    expect(within(menu).getByRole('menuitemradio', { name: /^Claude Sonnet/ })).toBeTruthy()
  })

  it('asks before Full access and sends the confirmation', async () => {
    const server = await startServer()
    const view = openWindow(windowApi(await openDevice(server)))

    await pick(view, /^Permissions: Default permissions$/, 'Full access')
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Turn on full access for Scout?')).toBeTruthy()
    expect(dialog.textContent).toContain('without asking you')
    expect(dialog.textContent).toContain('on Maru Server')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Allow full access' }))
    })

    expect(await view.findByRole('button', { name: 'Permissions: Full access' })).toBeTruthy()
    expect(settingsSent(server)).toEqual([
      {
        conversation: 'scout-main',
        key: expect.any(String) as string,
        permission: 'full',
        confirm: 'full-access',
      },
    ])
  })

  it('shows the server’s refusal and keeps the chat’s setting', async () => {
    const server = await startServer()
    const controls = await openDevice(server)
    const view = openWindow({
      ...windowApi(controls),
      patchSession: async (): Promise<PatchResult> => ({ ok: false, error: 'busy' }),
    })

    await pick(view, /^Permissions: Default permissions$/, 'Read only')

    expect((await view.findByRole('alert')).textContent).toBe('Could not change this chat: busy')
    expect(
      await view.findByRole('button', { name: 'Permissions: Default permissions' }),
    ).toBeTruthy()
  })

  it('turns the controls off while Maru Server is not connected', async () => {
    const view = openWindow(
      { controls: () => Promise.reject(new Error('offline')) },
      { connected: false, status: { kind: 'off' } },
    )
    expect(
      await view.findByRole('button', {
        name: 'Model: Model. Connect to Maru Server to change this.',
      }),
    ).toBeTruthy()
  })
})
