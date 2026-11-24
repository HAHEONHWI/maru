import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { readMap, replaceMap } from './yjson'

describe('collection json', () => {
  it('round-trips nested property values', () => {
    const doc = new Y.Doc()
    replaceMap(doc.getMap('props'), {
      status: 'open',
      tags: ['a', 'b'],
      when: { start: '2026-01-02' },
      done: true,
      rating: 4,
    })
    expect(readMap(doc, 'props')).toEqual({
      status: 'open',
      tags: ['a', 'b'],
      when: { start: '2026-01-02' },
      done: true,
      rating: 4,
    })
    doc.destroy()
  })
})
