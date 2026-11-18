import { describe, expect, it } from 'vitest'
import { keyAction, wheelLines } from './keys'

const key = (overrides: Partial<Parameters<typeof keyAction>[0]>) => ({
  type: 'keydown',
  key: '',
  code: '',
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...overrides,
})

describe('keyAction', () => {
  it('turns Shift+Tab into a back-tab, which ghostty-web gets wrong', () => {
    expect(keyAction(key({ key: 'Tab', code: 'Tab', shiftKey: true }), false)).toBe('back-tab')
    expect(keyAction(key({ key: 'Tab', code: 'Tab' }), false)).toBeNull()
    expect(keyAction(key({ key: 'Tab', shiftKey: true, type: 'keyup' }), false)).toBeNull()
  })

  it('copies on Ctrl+Shift+C everywhere and Cmd+C on a Mac', () => {
    const ctrlShiftC = key({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true })
    const cmdC = key({ key: 'c', code: 'KeyC', metaKey: true })
    expect(keyAction(ctrlShiftC, false)).toBe('copy')
    expect(keyAction(ctrlShiftC, true)).toBe('copy')
    expect(keyAction(cmdC, true)).toBe('copy')
    expect(keyAction(cmdC, false)).toBeNull()
  })

  it('leaves Ctrl+C to the terminal so it still interrupts', () => {
    expect(keyAction(key({ key: 'c', code: 'KeyC', ctrlKey: true }), false)).toBeNull()
    expect(keyAction(key({ key: 'c', code: 'KeyC', ctrlKey: true }), true)).toBeNull()
  })

  it('pastes on Ctrl+Shift+V everywhere and Cmd+V on a Mac', () => {
    const ctrlShiftV = key({ code: 'KeyV', ctrlKey: true, shiftKey: true })
    const cmdV = key({ code: 'KeyV', metaKey: true })
    expect(keyAction(ctrlShiftV, false)).toBe('paste')
    expect(keyAction(ctrlShiftV, true)).toBe('paste')
    expect(keyAction(cmdV, true)).toBe('paste')
    expect(keyAction(cmdV, false)).toBeNull()
    expect(
      keyAction(key({ code: 'KeyV', ctrlKey: true, shiftKey: true, altKey: true }), false),
    ).toBeNull()
  })

  it('leaves Ctrl+V to the terminal so apps can use it', () => {
    expect(keyAction(key({ code: 'KeyV', ctrlKey: true }), false)).toBeNull()
    expect(keyAction(key({ code: 'KeyV', ctrlKey: true }), true)).toBeNull()
  })

  it('opens find on Ctrl+F everywhere and Cmd+F on a Mac, without taking Ctrl+Shift+F', () => {
    expect(keyAction(key({ code: 'KeyF', ctrlKey: true }), false)).toBe('find')
    expect(keyAction(key({ code: 'KeyF', ctrlKey: true }), true)).toBe('find')
    expect(keyAction(key({ code: 'KeyF', metaKey: true }), true)).toBe('find')
    expect(keyAction(key({ code: 'KeyF', metaKey: true }), false)).toBeNull()
    expect(keyAction(key({ code: 'KeyF', ctrlKey: true, shiftKey: true }), false)).toBeNull()
  })
})

describe('wheelLines', () => {
  it('converts pixel, line, and page deltas to lines', () => {
    expect(wheelLines({ deltaY: 99, deltaMode: 0 }, 24)).toBe(3)
    expect(wheelLines({ deltaY: -3, deltaMode: 1 }, 24)).toBe(-3)
    expect(wheelLines({ deltaY: 1, deltaMode: 2 }, 24)).toBe(24)
  })
})
