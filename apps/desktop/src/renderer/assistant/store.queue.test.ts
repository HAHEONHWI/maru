// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeAssistant } from './fake'
import { createAssistantStore, selectQueue, selectTimeline, selectWorking } from './store'

const KEY = 'agent:research:battery'

afterEach(() => {
  vi.useRealTimers()
  window.localStorage.clear()
})

async function opened() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const api = createFakeAssistant()
  const send = vi.spyOn(api, 'send')
  const store = createAssistantStore(api)
  store.start()
  await vi.waitFor(() => expect(store.getState().synced).toBe(true))
  store.dispatch({ type: 'select-session', sessionKey: KEY })
  await vi.waitFor(() => expect(store.getState().transcripts[KEY]?.status).toBe('ready'))
  return { store, send }
}

const userTexts = (store: ReturnType<typeof createAssistantStore>) =>
  selectTimeline(store.getState(), Date.now()).flatMap((item) =>
    'message' in item && item.message.role === 'user' ? [item.message.text] : [],
  )

describe('server-owned message queue', () => {
  it('queues behind a turn this desktop did not start and Send now interrupts it', async () => {
    const { store, send } = await opened()
    expect(selectWorking(store.getState(), KEY)).toBe(true)
    const running = Object.values(store.getState().runs).find(
      (run) => run.sessionKey === KEY && run.state === 'running',
    )
    expect(running).toBeDefined()

    await store.send('Stop and do this', [], KEY)
    expect(send).toHaveBeenCalledOnce()
    const [queued] = selectQueue(store.getState(), KEY)
    expect(queued?.text).toBe('Stop and do this')
    expect(userTexts(store)).not.toContain('Stop and do this')

    await store.queue(KEY, { kind: 'send-now', turnId: queued?.turnId ?? '' })
    expect(selectQueue(store.getState(), KEY)).toEqual([])
    expect(store.getState().runs[running?.runId ?? '']?.state).toBe('aborted')
    await vi.advanceTimersByTimeAsync(2000)
    const next = Object.values(store.getState().runs).find(
      (run) => run.sessionKey === KEY && run.runId !== running?.runId,
    )
    expect(next?.state).toBe('running')
    expect(userTexts(store)).toContain('Stop and do this')
  })

  it('keeps a post another member already has in the thread while its delivery waits', async () => {
    const { store } = await opened()
    const transcript = store.getState().transcripts[KEY]
    const post =
      transcript?.status === 'ready'
        ? transcript.messages.find((message) => message.role === 'user')
        : undefined
    if (!post) throw new Error('no user message')
    const item = { turnId: 'turn-waiting', messageId: post.id, text: post.text }

    store.dispatch({ type: 'queue', sessionKey: KEY, items: [{ ...item, waitingFor: 'chief' }] })
    expect(userTexts(store)).toContain(post.text)

    store.dispatch({ type: 'queue', sessionKey: KEY, items: [item] })
    expect(userTexts(store)).not.toContain(post.text)
  })

  it('puts the strip back when the server refuses a change', async () => {
    const { store } = await opened()
    await store.send('Later', [], KEY)
    const before = selectQueue(store.getState(), KEY)
    await store.queue(KEY, { kind: 'remove', turnId: 'not-a-queued-turn' })
    expect(selectQueue(store.getState(), KEY)).toEqual(before)
  })
})
