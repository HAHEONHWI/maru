import { describe, expect, it, vi } from 'vitest'
import type { DiscordClient } from './client'
import { createDiscordPresence } from './presence'

function client() {
  const setWorking = vi.fn()
  const stop = vi.fn()
  const presence = createDiscordPresence({ setWorking, stop } as Pick<
    DiscordClient,
    'setWorking' | 'stop'
  >)
  return { presence, setWorking, stop }
}

describe('Discord presence from turn state', () => {
  it('is Working while any turn is running, then Idle', () => {
    const { presence, setWorking } = client()
    presence.noteRun({ runId: 'one', state: 'running' })
    presence.noteRun({ runId: 'two', state: 'running' })
    presence.noteRun({ runId: 'one', state: 'done' })
    expect(setWorking.mock.calls).toEqual([[true]])
    presence.noteRun({ runId: 'two', state: 'error' })
    expect(setWorking.mock.calls).toEqual([[true], [false]])
  })

  it('ignores an empty id and a repeat of the same state', () => {
    const { presence, setWorking } = client()
    presence.noteRun({ runId: '', state: 'running' })
    presence.noteRun({ runId: 'one', state: 'done' })
    expect(setWorking).not.toHaveBeenCalled()
  })

  it('stops the client', () => {
    const { presence, stop } = client()
    presence.stop()
    expect(stop).toHaveBeenCalledOnce()
  })
})
