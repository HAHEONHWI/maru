// @vitest-environment jsdom
import {
  createDeviceIdentity,
  publicKeyRawBase64Url,
  signDevicePayload,
} from '@chaeyn/maru-openclaw-bridge'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex, AssistantPush } from '../../shared/assistant'
import { createServerAssistant } from '../../main/server/assistant'
import { connectMaruServer } from '../../main/server/client'
import { FakeMaruServer } from '../../main/server/fake-server'
import { AssistantApp } from './AssistantPanel'

const KEY = 'agent:scout:main'
const CONVERSATION = 'scout-main'

const cleanups: (() => Promise<void> | void)[] = []
beforeEach(async () => {
  const { resetToasts } = await import('./toasts')
  resetToasts()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(async () => {
  cleanup()
  for (const step of cleanups.splice(0).reverse()) await step()
})

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
  agents: [
    {
      id: 'scout',
      name: 'Scout',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
      backend: 'maru-server',
    },
  ],
  sessions: [
    {
      key: KEY,
      agentId: 'scout',
      title: 'Scout',
      preview: '',
      updatedAt: Date.now(),
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
  serverPaired: true,
  server: { kind: 'connected' },
}

async function serverPanel() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  server.userMessage(CONVERSATION, 'q-1', 'Plan my week')
  server.reply('turn-q-1', 'Here is the plan.')
  server.userMessage(CONVERSATION, 'q-2', 'Block Tuesday')
  server.reply('turn-q-2', 'Blocked Tuesday.')
  const keys = createDeviceIdentity()
  const device = server.addDevice(publicKeyRawBase64Url(keys.publicKeyPem))
  const listeners = new Set<(push: AssistantPush) => void>()
  let chat: ReturnType<typeof createServerAssistant> | null = null
  const client = connectMaruServer({
    url: server.url,
    device,
    sign: (text) => signDevicePayload(keys.privateKeyPem, text),
    headers: () => undefined,
    onStatus: () => undefined,
    onRoster: () => undefined,
    onEvent: (frame) => chat?.apply(frame),
    delay: () => 5,
  })
  cleanups.push(() => client.stop())
  chat = createServerAssistant({
    call: (method, params, answered) => client.call(method, params, answered),
    roster: () => client.roster(),
    emit: (push) => {
      for (const listener of listeners) listener(push)
    },
  })
  await vi.waitFor(() => expect(client.roster().bots).toHaveLength(1))
  const serverChat = chat
  const api = {
    snapshot: async () => ({ index, runs: [], subagents: [] }),
    openSession: (sessionKey: string | null) =>
      sessionKey ? serverChat.openSession(sessionKey) : Promise.resolve([]),
    readSession: (sessionKey: string) => serverChat.openSession(sessionKey),
    send: (input) => serverChat.send(input),
    abort: (sessionKey: string) => serverChat.abort(sessionKey),
    react: (input) => serverChat.react(input),
    listReactions: async (sessionKey: string) => serverChat.reactions(sessionKey),
    controls: () => new Promise<never>(() => undefined),
    patchSession: async () => ({ ok: false as const, error: 'unused' }),
    subscribe: (listener: (push: AssistantPush) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    requestScopeUpgrade: async () => undefined,
  } satisfies Partial<AssistantApi> as unknown as AssistantApi
  render(
    <AssistantApp
      api={api}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={null}
    />,
  )
  const log = await screen.findByRole('log', { name: 'Conversation' })
  await within(log).findByText('Blocked Tuesday.')
  const composer = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Scout' })
  return { server, log, composer }
}

function messageEl(log: HTMLElement, id: string): HTMLElement {
  const element = log.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
  if (!element) throw new Error(`no message ${id}`)
  return element
}

describe('a Maru Server bot’s messages', () => {
  it('edits and resends the last message through conversation.edit', async () => {
    const { server, log, composer } = await serverPanel()
    fireEvent.click(
      within(messageEl(log, 'q-2')).getByRole('button', { name: 'Edit and resend (E)' }),
    )
    expect(composer.value).toBe('Block Tuesday')
    fireEvent.change(composer, { target: { value: 'Block Wednesday' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send edited message' }))

    await vi.waitFor(() =>
      expect(
        server.requests.flatMap((request) =>
          request.method === 'conversation.edit' ? [request.params] : [],
        ),
      ).toEqual([
        {
          conversation: CONVERSATION,
          message: 'q-2',
          text: 'Block Wednesday',
          key: expect.any(String) as string,
        },
      ]),
    )
    await within(log).findByText('Block Wednesday')
    await vi.waitFor(() =>
      expect(log.querySelector('[data-message-id="reply-turn-q-2"]')).toBeNull(),
    )
    expect(server.messages(CONVERSATION).find((row) => row.id === 'reply-turn-q-2')?.replaced).toBe(
      true,
    )
  })

  it('adds and removes a reaction with message.react and shows the bot’s', async () => {
    const { server, log } = await serverPanel()
    fireEvent.keyDown(messageEl(log, 'reply-turn-q-2'), { key: '+' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Thumbs up' }))

    const chip = await within(messageEl(log, 'reply-turn-q-2')).findByRole('button', {
      name: 'Thumbs up, 1. You reacted. Press to remove.',
    })
    expect(chip.getAttribute('aria-pressed')).toBe('true')

    await act(async () => server.react('q-2', '🎉', 'scout'))
    expect(
      await within(messageEl(log, 'q-2')).findByRole('button', { name: /^Party, 1\./ }),
    ).toBeTruthy()

    fireEvent.click(chip)
    await vi.waitFor(() =>
      expect(
        within(messageEl(log, 'reply-turn-q-2')).queryByRole('list', { name: 'Reactions' }),
      ).toBeNull(),
    )
    await vi.waitFor(() =>
      expect(
        server.requests.flatMap((request) =>
          request.method === 'message.react' ? [request.params] : [],
        ),
      ).toHaveLength(2),
    )
    expect(
      server.requests.flatMap((request) =>
        request.method === 'message.react' ? [request.params] : [],
      ),
    ).toEqual([
      { message: 'reply-turn-q-2', emoji: '👍', key: expect.any(String) as string },
      { message: 'reply-turn-q-2', emoji: '👍', key: expect.any(String) as string, remove: true },
    ])
  })
})
