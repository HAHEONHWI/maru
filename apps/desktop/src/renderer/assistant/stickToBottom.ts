/** Threshold from the bottom that still counts as "following" the stream. */
export const STICK_THRESHOLD_PX = 96

export type StickState = {
  /** Auto-scroll follows new chunks while true. */
  following: boolean
  /** True when the tail grew while the user had paused follow. */
  hasNew: boolean
}

export type StickEvent =
  | { type: 'opened'; pinToNewDivider: boolean }
  | { type: 'user-scroll-away' }
  | { type: 'near-bottom-changed'; near: boolean }
  | { type: 'content-grew' }
  | { type: 'jump-to-latest' }
  | { type: 'user-sent' }

export type StickMetrics = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export function distanceFromBottom(metrics: StickMetrics): number {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight
}

export function isNearBottom(metrics: StickMetrics, thresholdPx = STICK_THRESHOLD_PX): boolean {
  return distanceFromBottom(metrics) <= thresholdPx
}

/** Wheel / trackpad motion toward older content (negative deltaY). */
export function wheelScrollsAway(deltaY: number): boolean {
  return deltaY < 0
}

/**
 * Finger moved down on the surface → content moves up → older messages.
 * `deltaY` is `touch.clientY - startClientY`.
 */
export function touchScrollsAway(deltaY: number): boolean {
  return deltaY > 0
}

export function reduceStick(state: StickState, event: StickEvent): StickState {
  switch (event.type) {
    case 'opened':
      return event.pinToNewDivider
        ? { following: false, hasNew: false }
        : { following: true, hasNew: false }
    case 'user-scroll-away':
      return { following: false, hasNew: state.hasNew }
    case 'near-bottom-changed':
      if (event.near) return { following: true, hasNew: false }
      return { following: false, hasNew: state.hasNew }
    case 'content-grew':
      if (state.following) return state
      return { following: false, hasNew: true }
    case 'jump-to-latest':
    case 'user-sent':
      return { following: true, hasNew: false }
  }
}

/** Latest user bubble id in the thread, used to resume follow after send. */
export function trailingUserMessageId(
  items: ReadonlyArray<{ kind: string; message?: { id: string; role: string } }>,
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item?.kind === 'bubble' && item.message?.role === 'user') return item.message.id
  }
  return null
}
