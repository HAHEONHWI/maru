import { describe, expect, it } from 'vitest'
import {
  READ_ALOUD_IDLE,
  readAloudReducer,
  replyPhase,
  type ReadAloudEvent,
  type ReadAloudState,
} from './readAloudMachine'

function run(...events: ReadAloudEvent[]): ReadAloudState {
  return events.reduce(readAloudReducer, READ_ALOUD_IDLE)
}

describe('read aloud state machine', () => {
  it('loads, plays, and returns to idle when the reply ends', () => {
    expect(run({ type: 'press', reply: 'a' })).toEqual({ phase: 'loading', run: 1, reply: 'a' })
    const playing = run({ type: 'press', reply: 'a' }, { type: 'sounding', run: 1 })
    expect(playing).toEqual({ phase: 'playing', run: 1, reply: 'a' })
    expect(readAloudReducer(playing, { type: 'end', run: 1 })).toEqual({ phase: 'idle', run: 1 })
  })

  it('stops when the same reply is pressed while loading or playing', () => {
    expect(run({ type: 'press', reply: 'a' }, { type: 'press', reply: 'a' })).toEqual({
      phase: 'idle',
      run: 1,
    })
    expect(
      run(
        { type: 'press', reply: 'a' },
        { type: 'sounding', run: 1 },
        { type: 'press', reply: 'a' },
      ),
    ).toEqual({ phase: 'idle', run: 1 })
  })

  it('moves to another reply in a new run, so the first run cannot resume', () => {
    const second = run(
      { type: 'press', reply: 'a' },
      { type: 'sounding', run: 1 },
      { type: 'press', reply: 'b' },
    )
    expect(second).toEqual({ phase: 'loading', run: 2, reply: 'b' })
    expect(readAloudReducer(second, { type: 'sounding', run: 1 })).toBe(second)
    expect(readAloudReducer(second, { type: 'end', run: 1 })).toBe(second)
    expect(replyPhase(second, 'a')).toBe('idle')
    expect(replyPhase(second, 'b')).toBe('loading')
  })

  it('stops on leave only for the reply that is reading', () => {
    const playing = run({ type: 'press', reply: 'a' }, { type: 'sounding', run: 1 })
    expect(readAloudReducer(playing, { type: 'leave', reply: 'b' })).toBe(playing)
    expect(readAloudReducer(playing, { type: 'leave', reply: 'a' })).toEqual({
      phase: 'idle',
      run: 1,
    })
  })
})
