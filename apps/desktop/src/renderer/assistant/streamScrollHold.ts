import { touchScrollsAway, wheelScrollsAway } from './stickToBottom'

/** A programmatic scroll the user can cancel by scrolling themselves. */
export type ProgrammaticScroll = {
  ignore: boolean
  generation: number
}

export function createProgrammaticScroll(): ProgrammaticScroll {
  return { ignore: false, generation: 0 }
}

/**
 * Drop a pending scroll-to-bottom. The in-flight animation frame sees the new
 * generation and must not write scrollTop. `ignore` clears so the user's own
 * scroll is counted.
 */
export function cancelProgrammaticScroll(programmatic: ProgrammaticScroll): void {
  programmatic.generation += 1
  programmatic.ignore = false
}

const AWAY_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

export function keyScrollsAway(key: string): boolean {
  return AWAY_KEYS.has(key)
}

export function keyClaimsScroll(key: string): boolean {
  return SCROLL_KEYS.has(key)
}

export type ScrollIntent = { cancel: true; away: boolean }

/** Keyboard scrolling cancels a pending follow. Up, Page Up, and Home also pause it. */
export function keyboardScrollIntent(key: string, modified: boolean): ScrollIntent | null {
  if (modified || !keyClaimsScroll(key)) return null
  return { cancel: true, away: keyScrollsAway(key) }
}

/** Wheel and trackpad ticks. Zoom gestures (ctrl) and zero deltas are not scrolling. */
export function wheelScrollIntent(deltaY: number, zooming: boolean): ScrollIntent | null {
  if (zooming || deltaY === 0) return null
  return { cancel: true, away: wheelScrollsAway(deltaY) }
}

/** Touch movement. A finger moving down scrolls toward older rows. */
export function touchScrollIntent(deltaY: number | null): ScrollIntent | null {
  if (deltaY === null || deltaY === 0) return null
  return { cancel: true, away: touchScrollsAway(deltaY) }
}

export type ScrollbarBox = {
  offsetWidth: number
  clientWidth: number
  offsetHeight: number
  clientHeight: number
  getBoundingClientRect(): Pick<DOMRect, 'right' | 'bottom' | 'width' | 'height'>
}

/** True when the pointer is on the scrollbar, not on the message text. */
export function pointerOnScrollbar(
  element: ScrollbarBox,
  clientX: number,
  clientY: number,
): boolean {
  const barX = element.offsetWidth - element.clientWidth
  const barY = element.offsetHeight - element.clientHeight
  if (barX <= 1 && barY <= 1) return false
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const onVertical = barX > 1 && clientX >= rect.right - barX && clientX <= rect.right + 1
  const onHorizontal = barY > 1 && clientY >= rect.bottom - barY && clientY <= rect.bottom + 1
  return onVertical || onHorizontal
}
