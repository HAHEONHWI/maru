import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { addView, setRowProperty, setViewFilters } from './edit'
import { parseViews, type ViewDef } from './model'
import { readArray } from './yjson'

const view: ViewDef = {
  id: 'view-main',
  name: 'Table',
  type: 'table',
  filters: [],
  sorts: [],
  properties: null,
  group: null,
}

describe('collection edits', () => {
  it('shows a filter saved on one document on another', () => {
    const local = new Y.Doc()
    const remote = new Y.Doc()
    addView(local, view, [])
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(local))
    setViewFilters(
      local,
      view.id,
      [{ property: 'status', operator: 'eq', value: 'open' }],
      parseViews(readArray(local, 'views')),
    )
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(local, Y.encodeStateVector(remote)))
    expect(parseViews(readArray(remote, 'views'))[0]?.filters).toEqual([
      { property: 'status', operator: 'eq', value: 'open' },
    ])
    local.destroy()
    remote.destroy()
  })

  it('sends a select change to the other document', () => {
    const local = new Y.Doc()
    const remote = new Y.Doc()
    setRowProperty(local, 'status', 'done')
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(local))
    expect(remote.getMap('props').get('status')).toBe('done')
    local.destroy()
    remote.destroy()
  })
})
