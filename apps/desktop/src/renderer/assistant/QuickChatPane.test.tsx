/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent } from '../../shared/assistant'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import { setCurrentLanguage } from '../../shared/i18n'
import type { QuickApi } from '../../shared/quick'
import { QuickChatPane } from './QuickChatPane'
import { createFakeQuickApi, setQuickApi } from './quickClient'
import { UiProvider } from './ui'

const AGENT: Agent = {
  id: 'chief',
  name: 'Chief of Staff',
  emoji: '🧭',
  title: 'Coordinator',
  isDefault: true,
  status: 'idle',
  unread: 0,
  activity: null,
}

function connectedTo(features: readonly string[]) {
  const view: MaruServerView = {
    reach: { kind: 'address', url: 'http://test-box.example.com:8787' },
    status: { kind: 'connected', features },
  }
  const maruServer: Partial<MaruServerApi> = {
    get: async () => view,
    onChange: () => () => undefined,
  }
  Object.defineProperty(window, 'maru', {
    value: { connection: { maruServer } },
    configurable: true,
    writable: true,
  })
}

function renderPane(props?: Partial<Parameters<typeof QuickChatPane>[0]>) {
  const onClose = props?.onClose ?? vi.fn()
  const onContinued = props?.onContinued ?? vi.fn()
  return {
    onClose,
    onContinued,
    ...render(
      <UiProvider container={document.body}>
        <QuickChatPane agent={AGENT} onClose={onClose} onContinued={onContinued} {...props} />
      </UiProvider>,
    ),
  }
}

afterEach(() => {
  cleanup()
  setQuickApi(null)
  setCurrentLanguage('en')
  Reflect.deleteProperty(window, 'maru')
})

describe('QuickChatPane', () => {
  it('renders the empty pane with the memory notice and lets the user ask a question', async () => {
    setQuickApi(createFakeQuickApi('empty'))
    renderPane()

    expect(
      await screen.findByText('Quick chat does not change what Chief of Staff remembers.'),
    ).toBeTruthy()
    expect(screen.getByText('Ask Chief of Staff anything')).toBeTruthy()

    const clearButton = screen.getByRole('button', { name: 'Clear' })
    expect((clearButton as HTMLButtonElement).disabled).toBe(true)

    const input = screen.getByPlaceholderText('Ask Chief of Staff…')
    fireEvent.change(input, { target: { value: 'What is due Friday?' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByText('What is due Friday?')).toBeTruthy()
    expect(await screen.findByText(/Nothing was saved to memory/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })

  it('renders a short exchange, continues in main chat, and clears messages', async () => {
    const api = createFakeQuickApi('exchange')
    const continueSpy = vi.spyOn(api, 'continueInMain')
    const clearSpy = vi.spyOn(api, 'clear')
    setQuickApi(api)
    const onContinued = vi.fn()

    renderPane({ onContinued })

    expect(await screen.findByText('What is our deploy checklist for Friday?')).toBeTruthy()
    expect(screen.getByText('Read facts.md')).toBeTruthy()
    expect(screen.getByText(/smoke suite first/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Continue in main chat' }))
    await waitFor(() => expect(continueSpy).toHaveBeenCalledTimes(1))
    expect(continueSpy.mock.calls[0]?.[1]).toBe('quick-q-1')
    expect(onContinued).toHaveBeenCalledWith('chief')
    expect(await screen.findByRole('button', { name: 'Continued in main chat' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(clearSpy).toHaveBeenCalledWith('chief'))
    expect(await screen.findByText('Ask Chief of Staff anything')).toBeTruthy()
  })

  it('renders a refused write step and offers Continue in main chat', async () => {
    setQuickApi(createFakeQuickApi('refused'))
    renderPane()

    expect(await screen.findByText('Not allowed in Quick chat')).toBeTruthy()
    expect(
      screen.getByText('Quick chat is read-only. To change anything, continue in the main chat.'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Continue in main chat' })).toBeTruthy()
  })

  it('shows UpdateNeeded without calling quick.open when the server lacks the feature', async () => {
    connectedTo(['hello', 'app.version', 'bot.list'])
    const open = vi.fn()
    const api: QuickApi = {
      ...createFakeQuickApi('empty'),
      open,
    }
    setQuickApi(api)
    renderPane()

    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
    expect(open).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('shows UpdateNeeded when quick.open returns an outdated error', async () => {
    setQuickApi(createFakeQuickApi('outdated'))
    renderPane()

    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
  })

  it('renders Korean copy while keeping Worker in English', async () => {
    setCurrentLanguage('ko')
    setQuickApi(createFakeQuickApi('korean'))
    renderPane()

    expect(
      await screen.findByText('빠른 대화는 Chief of Staff의 기억을 바꾸지 않아요.'),
    ).toBeTruthy()
    expect(screen.getByText(/Worker 점검 항목/)).toBeTruthy()
    expect(screen.getByText(/실행 중인 Worker 상태/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '비우기' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '기본 대화에서 이어가기' })).toBeTruthy()
  })

  it('translates the fixed refused-write notice in Korean', async () => {
    setCurrentLanguage('ko')
    setQuickApi(createFakeQuickApi('refused'))
    renderPane()

    expect(await screen.findByText('빠른 대화에서는 쓸 수 없어요')).toBeTruthy()
    expect(
      screen.getByText('빠른 대화는 읽기 전용이에요. 내용을 바꾸려면 기본 대화에서 이어가세요.'),
    ).toBeTruthy()
  })

  it('clears an expired quick chat automatically and closes on Escape', async () => {
    const base = createFakeQuickApi('exchange')
    const clearSpy = vi.fn(base.clear)
    setQuickApi({
      ...base,
      open: async (bot) => {
        const result = await base.open(bot)
        if (!result.ok) return result
        return {
          ok: true,
          value: { ...result.value, expiresAt: '2020-01-01T00:00:00.000Z' },
        }
      },
      clear: clearSpy,
    })
    const onClose = vi.fn()
    renderPane({ onClose })

    await waitFor(() => expect(clearSpy).toHaveBeenCalledWith('chief'))

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
