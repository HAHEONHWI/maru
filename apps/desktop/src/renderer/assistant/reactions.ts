import type { ReactionSummary } from '../../shared/assistant'

/**
 * One emoji under a message. `mine` is what this device knows: the Gateway's summaries do not
 * say which identity is the user's. `localOnly` holds why the Gateway did not take the reaction.
 */
export type ReactionView = { emoji: string; count: number; mine: boolean; localOnly: string | null }

/** Reactions per message id in one session. */
export type SessionReactions = Record<string, ReactionView[]>

/** Reactions the Gateway refused, kept on this device: emojis per message id per session. */
export type LocalReactionStore = {
  read(sessionKey: string): Record<string, string[]>
  write(sessionKey: string, messageId: string, emojis: string[]): void
}

export const LOCAL_ONLY_REASON = 'This message has no Gateway id yet.'

/** Builds the views for one message from Gateway summaries, keeping what this device knows. */
export function mergeReactions(
  summaries: ReactionSummary[],
  previous: ReactionView[],
  local: string[],
  localReason: string,
): ReactionView[] {
  const mine = new Set(previous.filter((view) => view.mine).map((view) => view.emoji))
  const views: ReactionView[] = summaries.map((summary) => ({
    emoji: summary.emoji,
    count: summary.count,
    mine: summary.mine ?? mine.has(summary.emoji),
    localOnly: null,
  }))
  for (const emoji of local) {
    if (views.some((view) => view.emoji === emoji)) continue
    views.push({ emoji, count: 1, mine: true, localOnly: localReason })
  }
  return views
}

/** Adds or removes the user's reaction. Returns the new views and whether it was a removal. */
export function toggleReaction(
  current: ReactionView[],
  emoji: string,
): { views: ReactionView[]; remove: boolean } {
  const existing = current.find((view) => view.emoji === emoji)
  if (existing?.mine) {
    const views = current.flatMap((view) =>
      view.emoji !== emoji
        ? [view]
        : view.count > 1
          ? [{ ...view, count: view.count - 1, mine: false, localOnly: null }]
          : [],
    )
    return { views, remove: true }
  }
  const views = existing
    ? current.map((view) =>
        view.emoji === emoji ? { ...view, count: view.count + 1, mine: true } : view,
      )
    : [...current, { emoji, count: 1, mine: true, localOnly: null }]
  return { views, remove: false }
}

/** Marks the user's reaction with `emoji` as kept on this device only. */
export function markLocalOnly(
  views: ReactionView[],
  emoji: string,
  reason: string,
): ReactionView[] {
  return views.map((view) =>
    view.emoji === emoji && view.mine ? { ...view, localOnly: reason } : view,
  )
}

/** The emojis of the user's local-only reactions, for saving. */
export function localEmojis(views: ReactionView[]): string[] {
  return views.filter((view) => view.mine && view.localOnly !== null).map((view) => view.emoji)
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key))
}

const STORAGE_KEY = 'maru.local-reactions.v1'

type Saved = Record<string, Record<string, string[]>>

/** Local-only reactions in `localStorage`, or in memory when it is unavailable. */
export function createLocalReactionStore(storage: Storage | null): LocalReactionStore {
  let memory: Saved = {}
  const load = (): Saved => {
    if (!storage) return memory
    try {
      const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}')
      return typeof parsed === 'object' && parsed !== null ? (parsed as Saved) : {}
    } catch {
      return {}
    }
  }
  const save = (saved: Saved) => {
    memory = saved
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(saved))
    } catch {
      // Full or blocked storage keeps the reaction for this run only.
    }
  }
  return {
    read: (sessionKey) => load()[sessionKey] ?? {},
    write(sessionKey, messageId, emojis) {
      const saved = load()
      const others = without(saved[sessionKey] ?? {}, messageId)
      const session = emojis.length ? { ...others, [messageId]: emojis } : others
      const rest = without(saved, sessionKey)
      save(Object.keys(session).length ? { ...rest, [sessionKey]: session } : rest)
    },
  }
}
