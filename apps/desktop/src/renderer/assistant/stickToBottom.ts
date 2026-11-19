/** Threshold from the bottom that still counts as "following" the stream. */
export const STICK_THRESHOLD_PX = 96

export const BOTTOM_SLOP_PX = 4

export const PANE_SHOWN_EVENT = 'maru:pane-shown'

export type StickState = {
  /** Auto-scroll follows new chunks while true. */
  following: boolean
  /** True when the tail grew while the user had paused follow. */
  hasNew: boolean
  /** Ids of messages that arrived while paused, oldest first. The scroll-to-bottom button counts them. */
  unseen: readonly string[]
}

const none: readonly string[] = []

export type StickEvent =
  | { type: 'opened'; pinToNewDivider: boolean }
  | { type: 'user-scroll-away' }
  | { type: 'near-bottom-changed'; near: boolean }
  | { type: 'content-grew'; newIds: readonly string[] }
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

export function isAtTrueBottom(metrics: StickMetrics, slopPx = BOTTOM_SLOP_PX): boolean {
  return distanceFromBottom(metrics) <= slopPx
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
      return { following: !event.pinToNewDivider, hasNew: false, unseen: none }
    case 'user-scroll-away':
      return { ...state, following: false }
    case 'near-bottom-changed':
      if (event.near) return { following: true, hasNew: false, unseen: none }
      return { ...state, following: false }
    case 'content-grew': {
      if (state.following) return state
      const added = event.newIds.filter((id) => !state.unseen.includes(id))
      const unseen = added.length > 0 ? [...state.unseen, ...added] : state.unseen
      return { following: false, hasNew: true, unseen }
    }
    case 'jump-to-latest':
    case 'user-sent':
      return { following: true, hasNew: false, unseen: none }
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
