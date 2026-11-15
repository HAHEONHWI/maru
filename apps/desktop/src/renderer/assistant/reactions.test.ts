import { describe, expect, it } from 'vitest'
import {
  createLocalReactionStore,
  localEmojis,
  markLocalOnly,
  mergeReactions,
  toggleReaction,
  type ReactionView,
} from './reactions'

const view = (emoji: string, count: number, mine = false): ReactionView => ({
  emoji,
  count,
  mine,
  localOnly: null,
})

describe('toggleReaction', () => {
  it('adds a new emoji, joins an existing one, and removes the user’s own', () => {
    expect(toggleReaction([], '👍')).toEqual({ views: [view('👍', 1, true)], remove: false })
    expect(toggleReaction([view('👍', 2)], '👍')).toEqual({
      views: [view('👍', 3, true)],
      remove: false,
    })
    expect(toggleReaction([view('👍', 3, true)], '👍')).toEqual({
      views: [view('👍', 2)],
      remove: true,
    })
    expect(toggleReaction([view('👍', 1, true)], '👍')).toEqual({ views: [], remove: true })
  })
})

describe('mergeReactions', () => {
  it('keeps what this device knows and adds local-only reactions', () => {
    const merged = mergeReactions(
      [{ emoji: '👍', count: 2 }],
      [view('👍', 1, true)],
      ['🎉'],
      'Saved on this device only.',
    )
    expect(merged).toEqual([
      view('👍', 2, true),
      { emoji: '🎉', count: 1, mine: true, localOnly: 'Saved on this device only.' },
    ])
    expect(localEmojis(markLocalOnly(merged, '👍', 'no'))).toEqual(['👍', '🎉'])
  })
})

describe('createLocalReactionStore', () => {
  it('saves per session and message, and forgets empty entries', () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    } as Storage
    const store = createLocalReactionStore(storage)
    store.write('s1', 'm1', ['👍'])
    store.write('s1', 'm2', ['🎉'])
    expect(createLocalReactionStore(storage).read('s1')).toEqual({ m1: ['👍'], m2: ['🎉'] })
    store.write('s1', 'm1', [])
    store.write('s1', 'm2', [])
    expect(store.read('s1')).toEqual({})
    expect(data.get('maru.local-reactions.v1')).toBe('{}')
  })

  it('works in memory without storage', () => {
    const store = createLocalReactionStore(null)
    store.write('s1', 'm1', ['👍'])
    expect(store.read('s1')).toEqual({ m1: ['👍'] })
  })
})
