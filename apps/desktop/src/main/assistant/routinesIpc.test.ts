import { describe, expect, it } from 'vitest'
import { parseRoutineScheduleInput } from './routinesIpc'

describe('routine schedule input', () => {
  it('validates the three schedule shapes from the renderer', () => {
    expect(parseRoutineScheduleInput({ days: [1], times: [{ hour: 9, minute: 0 }] })).toEqual({
      days: [1],
      times: [{ hour: 9, minute: 0 }],
    })
    expect(parseRoutineScheduleInput({ kind: 'every', everyMs: 60_000 })).toEqual({
      kind: 'every',
      everyMs: 60_000,
    })
    expect(parseRoutineScheduleInput({ kind: 'at', atMs: 5 })).toEqual({ kind: 'at', atMs: 5 })
    expect(parseRoutineScheduleInput({ kind: 'every', everyMs: -1 })).toBeNull()
    expect(parseRoutineScheduleInput({ kind: 'event' })).toBeNull()
    expect(parseRoutineScheduleInput(null)).toBeNull()
  })
})
