import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_LOCATION, sessionKey, type RunId } from '../../shared/runs'
import {
  CLOSED_TAB_LIMIT,
  closedTabStack,
  noteTerminalPlace,
  recordClosedPane,
  resetClosedTabs,
  takeClosedTab,
} from './closedTabs'

const term = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-a' as RunId })

beforeEach(() => {
  resetClosedTabs()
})

describe('closed tab stack', () => {
  it('keeps the last 20 closes, newest first', () => {
    for (let index = 0; index < CLOSED_TAB_LIMIT + 1; index += 1) {
      recordClosedPane(
        { id: `web-${index}`, kind: 'browser', ref: `https://example.com/${index}` },
        { id: 'tabs-1', tabs: [{ id: `web-${index}` }] },
      )
    }
    const refs = closedTabStack().map((tab) => tab.ref)
    expect(refs).toHaveLength(CLOSED_TAB_LIMIT)
    expect(refs[0]).toBe(`https://example.com/${CLOSED_TAB_LIMIT}`)
    expect(refs.at(-1)).toBe('https://example.com/1')
    expect(takeClosedTab()?.ref).toBe(`https://example.com/${CLOSED_TAB_LIMIT}`)
  })

  it('stores the tab index and a terminal folder', () => {
    noteTerminalPlace(term, { location: LOCAL_LOCATION, folder: '/srv/work' })
    recordClosedPane(
      { id: 'term-1', kind: 'terminal', ref: term },
      {
        id: 'tabs-1',
        tabs: [{ id: 'doc-1' }, { id: 'term-1' }, { id: 'web-1' }],
      },
    )
    expect(takeClosedTab()).toEqual({
      kind: 'terminal',
      ref: term,
      groupId: 'tabs-1',
      index: 1,
      folder: '/srv/work',
      location: LOCAL_LOCATION,
    })
  })

  it('skips runs, empty terminals, and panes that are not in a tab group', () => {
    recordClosedPane(
      { id: 'run-1', kind: 'run', ref: 'run/local/r1' },
      {
        id: 'tabs-1',
        tabs: [{ id: 'run-1' }],
      },
    )
    recordClosedPane(
      { id: 'term-empty', kind: 'terminal', ref: null },
      {
        id: 'tabs-1',
        tabs: [{ id: 'term-empty' }],
      },
    )
    recordClosedPane({ id: 'web-1', kind: 'browser', ref: 'https://example.com/' }, null)
    expect(closedTabStack()).toEqual([])
  })
})
