// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex, Message } from '../../shared/assistant'
import { avatarColor } from '../../shared/agent-appearance'
import { parseGroupMentions, routeGroupPost, type GroupMemberName } from '../../shared/groupRouting'
import { agentAppearanceStore } from './agentAppearance'
import { Composer } from './Composer'
import { Conversation } from './Conversation'
import { AssistantContext, type AssistantEnvironment } from './context'
import { createBotGroup, resetBotGroupsCache } from './groups'
import { createAssistantStore, type AssistantState, type AssistantStore } from './store'
import { Thread, type ThreadItem } from './Thread'
import { UiProvider } from './ui'

const MEMBERS: GroupMemberName[] = [
  { id: 'chief', name: 'Chief of Staff', displayName: 'Chief of Staff' },
  { id: 'research', name: 'Research', displayName: 'Scout' },
  { id: 'writer', name: 'Writer', displayName: 'Copy Desk' },
]

const GROUP = {
  id: 'launch',
  sessionKey: 'agent:chief:group-launch',
  memberIds: MEMBERS.map((member) => member.id),
}

function typeInto(input: HTMLTextAreaElement, value: string, cursor = value.length) {
  fireEvent.change(input, { target: { value } })
  input.setSelectionRange(cursor, cursor)
  fireEvent.select(input)
}

function renderGroupComposer(mentionMembers?: readonly GroupMemberName[]) {
  const onSend = vi.fn()
  const onCancelIntent = vi.fn()
  render(
    <Composer
      placeholder="Message Launch"
      running={false}
      disabled={false}
      mentionMembers={mentionMembers}
      onSend={onSend}
      onAbort={vi.fn()}
      onCancelIntent={onCancelIntent}
    />,
    { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
  )
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Launch' })
  return { input, onSend, onCancelIntent }
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupsCache()
  vi.restoreAllMocks()
  await agentAppearanceStore.set('research', null)
  await agentAppearanceStore.set('writer', null)
})

describe('Composer @mention picker', () => {
  it('opens on @, filters prefix-then-substring, tracks aria-activedescendant, and keeps focus', () => {
    const { input } = renderGroupComposer(MEMBERS)
    input.focus()
    typeInto(input, '@')

    const listbox = screen.getByRole('listbox', { name: 'Mention a team member' })
    const options = within(listbox).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Chief of Staff@chief',
      'Scout@research',
      'Copy Desk@writer',
    ])
    expect(input.getAttribute('aria-controls')).toBe(listbox.id)
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id)
    expect(options[0]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(input)

    // Typing filters by name/id, prefix before substring
    typeInto(input, '@s')
    const filtered = within(listbox).getAllByRole('option')
    expect(filtered[0]?.textContent).toContain('Scout')
    expect(input.getAttribute('aria-activedescendant')).toBe(filtered[0]?.id)

    // Arrow keys move selection and update aria-activedescendant while composer keeps focus
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.getAttribute('aria-activedescendant')).toBe(filtered[1]?.id)
    expect(filtered[1]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(input)

    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(input.getAttribute('aria-activedescendant')).toBe(filtered[0]?.id)
  })

  it('picks on Enter or Tab without sending and inserts a routing-valid token plus space', () => {
    const { input, onSend } = renderGroupComposer(MEMBERS)
    input.focus()

    // First mention picked via ArrowDown + Enter
    typeInto(input, '@')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.value).toBe('@Scout ')
    expect(document.activeElement).toBe(input)

    // Second mention in the same message picked via filter + Tab
    typeInto(input, `${input.value}and @wri`)
    const listbox = screen.getByRole('listbox')
    expect(within(listbox).getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(input, { key: 'Tab' })

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.value).toBe('@Scout and @Copy Desk ')
    expect(document.activeElement).toBe(input)

    // Exact inserted message routes to both bots via shared/groupRouting.ts
    const finalText = `${input.value}compare notes`
    expect(parseGroupMentions(finalText, MEMBERS).map((mention) => mention.agentId)).toEqual([
      'research',
      'writer',
    ])
    expect(routeGroupPost(GROUP, MEMBERS, finalText)).toEqual({
      kind: 'direct',
      targets: [
        { agentId: 'research', sessionKey: 'agent:research:main' },
        { agentId: 'writer', sessionKey: 'agent:writer:main' },
      ],
    })
  })

  it('picks on mouse click without stealing focus from the composer', () => {
    const { input } = renderGroupComposer(MEMBERS)
    input.focus()
    typeInto(input, 'Hey @')

    const option = screen.getByRole('option', { name: /Copy Desk/ })
    const mouseDown = fireEvent.mouseDown(option)
    expect(mouseDown).toBe(false)
    fireEvent.click(option)

    expect(input.value).toBe('Hey @Copy Desk ')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(input)
  })

  it('closes on Escape and stays closed for that @ until a new @ is typed', () => {
    const { input } = renderGroupComposer(MEMBERS)
    input.focus()
    typeInto(input, '@sc')
    expect(screen.getByRole('listbox')).toBeTruthy()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(document.activeElement).toBe(input)

    // Continuing the dismissed @ word does not reopen
    typeInto(input, '@sco')
    expect(screen.queryByRole('listbox')).toBeNull()

    // Typing a fresh @ later opens the picker again
    typeInto(input, '@sco @')
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('colors a completed member mention and leaves an unknown @word plain', async () => {
    await agentAppearanceStore.set('research', { colorSlot: 2 })
    const { input } = renderGroupComposer(MEMBERS)
    input.focus()
    typeInto(input, '@Scout check this')
    const mark = document.querySelector<HTMLElement>('.composer-highlight .mention-ink')
    expect(mark?.textContent).toBe('@Scout')
    expect(mark?.style.getPropertyValue('--mention-color')).toBe(avatarColor(2).body)
    expect(document.activeElement).toBe(input)

    typeInto(input, '@nobody')
    expect(document.querySelector('.composer-highlight .mention-ink')).toBeNull()
    expect(input.value).toBe('@nobody')
  })

  it('keeps the mention highlight layer mounted across typing, mentions, and IME composition', () => {
    const { input } = renderGroupComposer(MEMBERS)
    input.focus()

    // Mounted even on an empty draft so the first keystroke never swaps text layers.
    const highlight = document.querySelector<HTMLElement>('.composer-highlight')
    expect(highlight).toBeTruthy()
    expect(input.classList.contains('is-mention-colored')).toBe(true)

    for (const draft of ['h', 'he', 'hel', 'hell', 'hello', 'hello @Scout ']) {
      typeInto(input, draft)
      expect(document.querySelector('.composer-highlight')).toBe(highlight)
      expect(input.classList.contains('is-mention-colored')).toBe(true)
    }
    expect(highlight?.querySelector('.mention-ink')?.textContent).toBe('@Scout')

    // Korean IME composition keeps the same highlight node mounted instead of swapping layers.
    fireEvent.compositionStart(input, { data: 'ㅇ' })
    typeInto(input, 'hello @Scout 안')
    expect(document.querySelector('.composer-highlight')).toBe(highlight)
    expect(input.classList.contains('is-mention-colored')).toBe(true)
    expect(highlight?.textContent).toBe('hello @Scout 안')

    fireEvent.compositionEnd(input, { data: '안' })
    typeInto(input, 'hello @Scout 안녕하세요')
    expect(document.querySelector('.composer-highlight')).toBe(highlight)
    expect(input.classList.contains('is-mention-colored')).toBe(true)
    expect(highlight?.textContent).toBe('hello @Scout 안녕하세요')
    expect(highlight?.querySelector('.mention-ink')?.textContent).toBe('@Scout')
  })

  it('never opens or mounts the mention highlight in 1:1 chats when mentionMembers is omitted', () => {
    const { input } = renderGroupComposer(undefined)
    expect(document.querySelector('.composer-highlight')).toBeNull()
    expect(input.classList.contains('is-mention-colored')).toBe(false)

    for (const draft of ['h', 'hello', 'hello @Scout ', 'hello @Scout 안녕하세요']) {
      typeInto(input, draft)
      expect(document.querySelector('.composer-highlight')).toBeNull()
      expect(input.classList.contains('is-mention-colored')).toBe(false)
    }
    typeInto(input, '@')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-haspopup')).toBeNull()
  })
})

function stubThreadEnvironment(): AssistantEnvironment {
  const state = {
    index: {
      agents: [],
      sessions: [],
      connection: { kind: 'connected' },
      routines: [],
    },
  } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  return { store } as AssistantEnvironment
}

function makeMessage(id: string, role: Message['role'], text: string): Message {
  return {
    id,
    role,
    text,
    timestamp: Date.UTC(2026, 10, 17, 12, 0, 0),
    attachments: [],
    error: false,
    tool: null,
  }
}

const panelCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'panel.css'), 'utf8')

function cssBlock(css: string, selector: string): string {
  const squashed = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|[}])\\s*${escaped}\\s*\\{`).exec(squashed)
  if (!match || match.index === undefined) throw new Error(`missing selector ${selector}`)
  const start = match.index + match[0].length
  const end = squashed.indexOf('}', start)
  if (end < 0) throw new Error(`unclosed block for ${selector}`)
  return squashed.slice(start, end)
}

describe('Sent message mentions', () => {
  it('renders group member mentions as plain inline text in sent user bubbles and leaves unknown @words and emails plain', async () => {
    const items: ThreadItem[] = [
      {
        kind: 'bubble',
        key: 'm1',
        message: makeMessage(
          'm1',
          'user',
          '@Scout and @Copy Desk check @nobody and ops@writer.example.com',
        ),
        delivery: { state: 'delivered' },
      },
      {
        kind: 'bubble',
        key: 'm2',
        message: makeMessage(
          'm2',
          'assistant',
          'Handing to @Scout (not `@Copy Desk` or @ghost).\n\n> @chief quoted',
        ),
        delivery: { state: 'delivered' },
      },
    ]

    const { container } = render(
      <AssistantContext.Provider value={stubThreadEnvironment()}>
        <UiProvider container={null}>
          <Thread items={items} label="Conversation" mentionMembers={MEMBERS} />
        </UiProvider>
      </AssistantContext.Provider>,
    )

    const userBubble = container.querySelector('[data-message-id="m1"] .bubble')
    if (!userBubble) throw new Error('expected user bubble')
    expect(userBubble.querySelectorAll('.mention-chip')).toHaveLength(0)
    const userMentions = Array.from(userBubble.querySelectorAll<HTMLElement>('.mention-sent'))
    expect(
      userMentions.map((mention) => [mention.textContent, mention.getAttribute('data-agent-id')]),
    ).toEqual([
      ['@Scout', 'research'],
      ['@Copy Desk', 'writer'],
    ])
    for (const mention of userMentions) {
      expect(mention.style.getPropertyValue('--mention-color')).toBe('')
    }
    expect(userBubble.textContent).toContain('@nobody')
    expect(userBubble.textContent).toContain('ops@writer.example.com')

    await waitFor(() =>
      expect(container.querySelector('[data-message-id="m2"] .markdown')).toBeTruthy(),
    )
    const assistantBubble = container.querySelector('[data-message-id="m2"] .bubble')
    if (!assistantBubble) throw new Error('expected assistant bubble')
    expect(assistantBubble.querySelectorAll('.mention-sent')).toHaveLength(0)
    const assistantChips = Array.from(assistantBubble.querySelectorAll('.mention-chip'))
    expect(assistantChips.map((chip) => chip.textContent)).toEqual(['@Scout'])
    expect(assistantBubble.querySelector('code')?.textContent).toBe('@Copy Desk')
    expect(assistantBubble.querySelector('blockquote .mention-chip')).toBeNull()
  })

  it('does not render mention marks in 1:1 threads', () => {
    const items: ThreadItem[] = [
      {
        kind: 'bubble',
        key: 'm1',
        message: makeMessage('m1', 'user', '@Scout hello'),
        delivery: { state: 'delivered' },
      },
    ]
    const { container } = render(
      <AssistantContext.Provider value={stubThreadEnvironment()}>
        <UiProvider container={null}>
          <Thread items={items} label="Conversation" />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    expect(container.querySelectorAll('.mention-chip, .mention-sent')).toHaveLength(0)
  })

  it('styles sent user mentions as plain blue inline text, keeps assistant chips avatar-colored, and leaves composer ink unchanged', async () => {
    await agentAppearanceStore.set('research', { colorSlot: 1 })
    await agentAppearanceStore.set('writer', { colorSlot: 5 })
    const items: ThreadItem[] = [
      {
        kind: 'bubble',
        key: 'm1',
        message: makeMessage('m1', 'user', '@Scout please ask @Copy Desk, not @nobody'),
        delivery: { state: 'delivered' },
      },
      {
        kind: 'bubble',
        key: 'm2',
        message: makeMessage('m2', 'assistant', 'Coordinating with @Scout and @Copy Desk'),
        delivery: { state: 'delivered' },
      },
    ]
    const { container } = render(
      <AssistantContext.Provider value={stubThreadEnvironment()}>
        <UiProvider container={null}>
          <Thread items={items} label="Conversation" mentionMembers={MEMBERS} />
        </UiProvider>
      </AssistantContext.Provider>,
    )

    const userBubble = container.querySelector('[data-message-id="m1"] .bubble')
    if (!userBubble) throw new Error('expected user bubble')
    const sentMentions = Array.from(userBubble.querySelectorAll<HTMLElement>('.mention-sent'))
    expect(userBubble.querySelectorAll('.mention-chip')).toHaveLength(0)
    expect(sentMentions.map((mention) => mention.textContent)).toEqual(['@Scout', '@Copy Desk'])
    expect(sentMentions[0]?.style.getPropertyValue('--mention-color')).toBe('')
    expect(sentMentions[1]?.style.getPropertyValue('--mention-color')).toBe('')
    expect(userBubble.textContent).toContain('@nobody')

    await waitFor(() =>
      expect(container.querySelector('[data-message-id="m2"] .markdown')).toBeTruthy(),
    )
    const assistantBubble = container.querySelector('[data-message-id="m2"] .bubble')
    if (!assistantBubble) throw new Error('expected assistant bubble')
    const assistantChips = Array.from(
      assistantBubble.querySelectorAll<HTMLElement>('.mention-chip'),
    )
    expect(assistantChips.map((chip) => chip.textContent)).toEqual(['@Scout', '@Copy Desk'])
    expect(assistantChips[0]?.style.getPropertyValue('--mention-color')).toBe(avatarColor(1).body)
    expect(assistantChips[1]?.style.getPropertyValue('--mention-color')).toBe(avatarColor(5).body)
    expect(assistantChips[0]?.style.getPropertyValue('--mention-color')).not.toBe(
      assistantChips[1]?.style.getPropertyValue('--mention-color'),
    )

    const sentRule = cssBlock(panelCss, '.mention-sent')
    expect(sentRule).toContain('display: inline')
    expect(sentRule).toContain('padding: 0')
    expect(sentRule).toContain('border: 0')
    expect(sentRule).toContain('border-radius: 0')
    expect(sentRule).toContain('background: transparent')
    expect(sentRule).toContain('box-shadow: none')
    expect(sentRule).toContain('color: var(--accent-text)')
    expect(sentRule).toContain('font-weight: var(--weight-medium)')

    const forcedColors = panelCss.match(/@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*?)\n\}/)
    expect(forcedColors?.[1]).toContain('.mention-sent')
    expect(forcedColors?.[1]).toContain('color: LinkText')
    expect(forcedColors?.[1]).toContain('border: 0')
    expect(forcedColors?.[1]).toContain('box-shadow: none')

    const composerRule = cssBlock(panelCss, '.mention-ink')
    expect(composerRule).toContain('color: var(--mention-color)')
  })
})

describe('Conversation group vs 1:1 mention wiring', () => {
  const agents: Agent[] = [
    {
      id: 'chief',
      name: 'Chief of Staff',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
    },
    {
      id: 'research',
      name: 'Research',
      emoji: null,
      title: null,
      isDefault: false,
      status: 'idle',
      unread: 0,
      activity: null,
    },
    {
      id: 'writer',
      name: 'Writer',
      emoji: null,
      title: null,
      isDefault: false,
      status: 'idle',
      unread: 0,
      activity: null,
    },
  ]

  function makeIndex(): AssistantIndex {
    return {
      connection: {
        kind: 'connected',
        serverVersion: 'test',
        scopes: ['operator.read', 'operator.write'],
        methods: ['chat.send'],
      },
      agents,
      sessions: [
        {
          key: 'agent:chief:main',
          agentId: 'chief',
          title: 'Main',
          preview: '',
          updatedAt: 1,
          unread: false,
          unreadCount: 0,
          readThrough: null,
          running: false,
          briefing: false,
        },
        {
          key: 'agent:chief:group-launch',
          agentId: 'chief',
          title: 'Launch',
          preview: '',
          updatedAt: 2,
          unread: false,
          unreadCount: 0,
          readThrough: null,
          running: false,
          briefing: false,
        },
      ],
      routines: [],
    }
  }

  function stubApi(index: AssistantIndex): AssistantApi {
    return {
      snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
      openSession: vi.fn(async () => []),
      readSession: vi.fn(async () => ({ messages: [], hasMore: false })),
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
      createGroupSession: vi.fn(async (input) => ({
        ok: true as const,
        sessionKey: input.sessionKey,
      })),
      deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
      setSessionLabel: vi.fn(async () => ({ ok: true as const })),
      agentToAgentPolicy: vi.fn(async () => ({
        ok: true as const,
        policy: { enabled: true, allow: null, canPatch: false },
      })),
      enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
      requestScopeUpgrade: vi.fn(async () => undefined),
      subscribe: vi.fn(() => () => undefined),
    }
  }

  it('shows the picker only in a group chat and never in a 1:1 chat', async () => {
    const group = createBotGroup({
      name: 'Launch',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research', 'writer'],
    })
    if (!group) throw new Error('expected created group')
    const api = stubApi(makeIndex())
    const store = createAssistantStore(api)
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
          workspaceLayout: null,
          modelAccounts: null,
        }}
      >
        <UiProvider container={null}>
          <Conversation onOpenConnection={vi.fn()} />
        </UiProvider>
      </AssistantContext.Provider>,
    )

    // In 1:1 chat: typing @ does not open a picker
    const oneToOneInput = screen.getByRole<HTMLTextAreaElement>('textbox')
    typeInto(oneToOneInput, '@')
    expect(screen.queryByRole('listbox')).toBeNull()

    // Switch to group chat: typing @ opens the picker with group members
    store.dispatch({
      type: 'select-group',
      groupId: group.id,
      coordinatorId: group.coordinatorId,
      sessionKey: group.sessionKey,
    })
    await vi.waitFor(() => expect(store.getState().view?.kind).toBe('group'))

    const groupInput = screen.getByRole<HTMLTextAreaElement>('textbox')
    typeInto(groupInput, '@')
    const listbox = screen.getByRole('listbox', { name: 'Mention a team member' })
    expect(within(listbox).getAllByRole('option')).toHaveLength(3)
  })
})
