import { describe, expect, it, vi } from 'vitest'
import { composerFill } from './composerFill'

describe('composerFill', () => {
  it('fills the composer bound to a conversation key', () => {
    const setText = vi.fn()
    const stop = composerFill.bind('chat:agent:research:main', { setText })

    expect(composerFill.available('chat:agent:research:main')).toBe(true)
    expect(composerFill.fill('chat:agent:research:main', 'The page "Page" reported 1 error.')).toBe(
      true,
    )
    expect(setText).toHaveBeenCalledWith('The page "Page" reported 1 error.')

    stop()
  })

  it('refuses a different conversation than the one bound', () => {
    const setText = vi.fn()
    const stop = composerFill.bind('chat:a', { setText })

    expect(composerFill.available('chat:b')).toBe(false)
    expect(composerFill.fill('chat:b', 'report')).toBe(false)
    expect(setText).not.toHaveBeenCalled()

    stop()
  })

  it('stops filling once the conversation unmounts', () => {
    const setText = vi.fn()
    const stop = composerFill.bind('chat:c', { setText })
    stop()

    expect(composerFill.available('chat:c')).toBe(false)
    expect(composerFill.fill('chat:c', 'report')).toBe(false)
    expect(setText).not.toHaveBeenCalled()
  })

  it('keeps the newer binding when an older one unbinds', () => {
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = composerFill.bind('chat:d', { setText: first })
    const stopSecond = composerFill.bind('chat:d', { setText: second })

    stopFirst()
    expect(composerFill.fill('chat:d', 'report')).toBe(true)
    expect(second).toHaveBeenCalledWith('report')
    expect(first).not.toHaveBeenCalled()

    stopSecond()
  })

  it('notifies subscribers when a conversation binds and unbinds', () => {
    const listener = vi.fn()
    const stopListening = composerFill.subscribe(listener)

    const stop = composerFill.bind('chat:e', { setText: vi.fn() })
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    expect(listener).toHaveBeenCalledTimes(2)

    stopListening()
  })
})
