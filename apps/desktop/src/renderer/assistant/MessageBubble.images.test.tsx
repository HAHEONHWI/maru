// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex, Message } from '../../shared/assistant'
import { AssistantApp } from './AssistantPanel'

const MAIN = 'agent:chief:main'
const now = Date.now()

/** Real-shaped Gateway image content block attachment (after parseMessage). */
const userShot: Message['attachments'][number] = {
  name: 'shot.png',
  mimeType: 'image/png',
  size: 12,
  url: 'data:image/png;base64,iVBORw0KGgo=',
  alt: 'Desk screenshot',
}

/** Real-shaped __openclaw.media http preview on an assistant reply. */
const assistantCrop: Message['attachments'][number] = {
  name: 'annotated-crop.png',
  mimeType: 'image/png',
  size: 380,
  url: 'https://example.com/annotated-crop.png',
  alt: 'Annotated crop',
}

const notesChip: Message['attachments'][number] = {
  name: 'notes.txt',
  mimeType: 'text/plain',
  size: 48,
  ref: 'media://inbound/notes---fake.txt',
}

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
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
      key: MAIN,
      agentId: 'chief',
      title: 'Photos',
      preview: '',
      updatedAt: now,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

const message = (
  id: string,
  role: Message['role'],
  text: string,
  minutesAgo: number,
  extra: Partial<Message> = {},
): Message => ({
  id,
  role,
  text,
  timestamp: now - minutesAgo * 60_000,
  attachments: [],
  error: false,
  tool: null,
  ...extra,
})

const history = [
  message('u1', 'user', 'Does this match?', 10, { attachments: [userShot] }),
  message('a1', 'assistant', 'Close. Here is a crop:', 9, {
    attachments: [assistantCrop, notesChip],
  }),
  message('u2', 'user', '', 8, {
    attachments: [
      userShot,
      {
        name: 'second.png',
        mimeType: 'image/png',
        size: 20,
        url: 'data:image/png;base64,bbbb',
        alt: 'Second shot',
      },
    ],
  }),
  message('a2', 'assistant', 'Three shots across views:', 7, {
    attachments: [
      assistantCrop,
      userShot,
      {
        name: 'third.png',
        mimeType: 'image/png',
        size: 32,
        url: 'data:image/png;base64,cccc',
        alt: 'Third shot',
      },
    ],
  }),
]

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(cleanup)

function stubApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => history),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-2' })),
    abort: vi.fn(async () => undefined),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function renderPanel() {
  render(
    <AssistantApp
      api={stubApi()}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={null}
    />,
  )
  const log = await screen.findByRole('log', { name: 'Conversation' })
  await within(log).findByText('Does this match?')
  return log
}

function messageEl(log: HTMLElement, id: string): HTMLElement {
  const element = log.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
  if (!element) throw new Error(`no message ${id}`)
  return element
}

describe('message image layout', () => {
  it('renders user images above the text bubble from transcript fixtures', async () => {
    const log = await renderPanel()
    const user = messageEl(log, 'u1')
    const images = within(user).getByRole('list', { name: 'Images' })
    const bubble = user.querySelector('.bubble')
    expect(images.className).toContain('message-images')
    expect(images.className).toContain('message-images-single')
    expect(within(images).getByRole('img', { name: 'Desk screenshot' })).toBeTruthy()
    expect(bubble).toBeTruthy()
    if (!bubble) throw new Error('expected text bubble')
    expect(bubble.contains(images)).toBe(false)
    expect(images.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps assistant reply images above the bubble and file chips inside it', async () => {
    const log = await renderPanel()
    const assistant = messageEl(log, 'a1')
    const images = within(assistant).getByRole('list', { name: 'Images' })
    const files = within(assistant).getByRole('list', { name: 'Attachments' })
    const bubble = assistant.querySelector('.bubble')
    expect(images.className).toContain('message-images-single')
    expect(within(images).getByRole('img', { name: 'Annotated crop' })).toBeTruthy()
    expect(within(files).getByText('notes.txt')).toBeTruthy()
    expect(bubble?.contains(images)).toBe(false)
    expect(bubble?.contains(files)).toBe(true)
  })

  it('renders three bot images in a two-column grid and opens the lightbox on click', async () => {
    const log = await renderPanel()
    const multi = messageEl(log, 'a2')
    const images = within(multi).getByRole('list', { name: 'Images' })
    expect(images.className).toContain('message-images-grid')
    expect(within(images).getAllByRole('img')).toHaveLength(3)
    fireEvent.click(within(images).getByRole('button', { name: 'Open third.png' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('3 / 3')).toBeTruthy()
  })

  it('omits the empty text bubble for image-only messages and opens the lightbox', async () => {
    const log = await renderPanel()
    const onlyImages = messageEl(log, 'u2')
    expect(onlyImages.querySelector('.bubble')).toBeNull()
    const images = within(onlyImages).getByRole('list', { name: 'Images' })
    expect(images.className).toContain('message-images-grid')
    expect(within(onlyImages).getAllByRole('img')).toHaveLength(2)
    fireEvent.click(within(onlyImages).getByRole('button', { name: 'Open shot.png' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('1 / 2')).toBeTruthy()
  })
})
