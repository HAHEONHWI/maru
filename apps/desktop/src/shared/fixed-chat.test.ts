import { describe, expect, it } from 'vitest'
import { fixSavedLayout, fixedChatPane } from './fixed-chat'
import type { LayoutNode, PaneNode } from './workspace-layout'

function pane(id: string, kind: PaneNode['kind'], ref: string | null = null): PaneNode {
  return { type: 'pane', id, kind, ref }
}

function saved(tree: LayoutNode, extra: Partial<Parameters<typeof fixSavedLayout>[0]> = {}) {
  return fixSavedLayout({
    tree,
    focusedPaneId: extra.focusedPaneId ?? null,
    maximizedPaneId: extra.maximizedPaneId ?? null,
    poppedOut: extra.poppedOut ?? [],
    paneZooms: extra.paneZooms ?? {},
  })
}

describe('fixSavedLayout', () => {
  it('leaves a chat that is already fixed on the left untouched', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'split-1',
      direction: 'row',
      children: [pane('chat-1', 'chat', 'agent:main:s1'), pane('term-1', 'terminal', 'term/a')],
      sizes: [0.4, 0.6],
    }
    const doc = {
      tree,
      focusedPaneId: 'term-1',
      maximizedPaneId: null,
      poppedOut: [],
      paneZooms: { 'browser-1': 1.1 },
    }
    expect(fixSavedLayout(doc)).toBe(doc)
    expect(fixedChatPane(tree)?.id).toBe('chat-1')
  })

  it('moves a chat that sat on the right to the left and keeps its session', () => {
    const fixed = saved(
      {
        type: 'split',
        id: 'split-1',
        direction: 'row',
        children: [pane('term-1', 'terminal', 'term/a'), pane('chat-1', 'chat', 'agent:main:s1')],
        sizes: [0.6, 0.4],
      },
      { focusedPaneId: 'term-1' },
    )
    expect(fixed.tree).toMatchObject({
      type: 'split',
      direction: 'row',
      children: [
        { id: 'chat-1', kind: 'chat', ref: 'agent:main:s1' },
        { id: 'term-1', kind: 'terminal', ref: 'term/a' },
      ],
      sizes: [0.4, 0.6],
    })
    expect(fixed.focusedPaneId).toBe('term-1')
    expect(fixedChatPane(fixed.tree)?.ref).toBe('agent:main:s1')
  })

  it('pulls a chat out of a tab group and leaves the other tabs beside it', () => {
    const fixed = saved(
      {
        type: 'tabs',
        id: 'tabs-1',
        tabs: [
          pane('chat-1', 'chat', 'agent:main:s1'),
          pane('term-1', 'terminal', 'term/a'),
          pane('web-1', 'browser', 'https://example.com/'),
        ],
        activeId: 'chat-1',
      },
      { focusedPaneId: 'chat-1' },
    )
    expect(fixed.tree).toMatchObject({
      type: 'split',
      direction: 'row',
      children: [
        { id: 'chat-1', kind: 'chat' },
        {
          type: 'tabs',
          id: 'tabs-1',
          activeId: 'term-1',
          tabs: [
            { id: 'term-1', kind: 'terminal' },
            { id: 'web-1', kind: 'browser' },
          ],
        },
      ],
    })
  })

  it('turns a chat stacked above a terminal into a row', () => {
    const fixed = saved({
      type: 'split',
      id: 'split-1',
      direction: 'column',
      children: [pane('chat-1', 'chat'), pane('term-1', 'terminal', 'term/a')],
      sizes: [0.7, 0.3],
    })
    expect(fixed.tree).toMatchObject({
      direction: 'row',
      children: [
        { id: 'chat-1', kind: 'chat' },
        { id: 'term-1', kind: 'terminal' },
      ],
    })
  })

  it('docks a popped-out chat beside the other panes', () => {
    const fixed = saved(pane('term-1', 'terminal', 'term/a'), {
      focusedPaneId: 'term-1',
      poppedOut: [
        {
          id: 'pop-chat',
          pane: pane('chat-9', 'chat', 'agent:main:s9'),
          bounds: { x: 1, y: 2, width: 400, height: 300 },
          displayId: null,
        },
      ],
    })
    expect(fixed.poppedOut).toEqual([])
    expect(fixed.tree).toMatchObject({
      direction: 'row',
      children: [
        { id: 'chat-9', kind: 'chat', ref: 'agent:main:s9' },
        { id: 'term-1', kind: 'terminal' },
      ],
    })
  })

  it('keeps one chat when a saved layout had two, preferring the focused one', () => {
    const fixed = saved(
      {
        type: 'split',
        id: 'split-1',
        direction: 'row',
        children: [pane('chat-a', 'chat', 'agent:a:main'), pane('chat-b', 'chat', 'agent:b:main')],
        sizes: [0.5, 0.5],
      },
      { focusedPaneId: 'chat-b' },
    )
    expect(fixed.tree).toEqual(pane('chat-b', 'chat', 'agent:b:main'))
  })

  it('adds a fixed chat beside panes that were saved without one', () => {
    const fixed = saved(
      {
        type: 'tabs',
        id: 'tabs-notes',
        tabs: [pane('note-1', 'artifact', 'doc:plan')],
        activeId: 'note-1',
      },
      { focusedPaneId: 'note-1' },
    )
    expect(listChat(fixed.tree)).toMatchObject({ kind: 'chat', ref: null })
    expect(fixed.focusedPaneId).toBe('note-1')
    expect(fixed.tree).toMatchObject({
      direction: 'row',
      children: [{ kind: 'chat' }, { type: 'tabs', id: 'tabs-notes' }],
    })
  })

  it('clears maximize when the saved maximized pane was the chat', () => {
    const tree = pane('chat-1', 'chat', 'agent:main:s1')
    const fixed = saved(tree, { focusedPaneId: 'chat-1', maximizedPaneId: 'chat-1' })
    expect(fixed.tree).toBe(tree)
    expect(fixed.maximizedPaneId).toBeNull()
  })
})

function listChat(tree: LayoutNode): PaneNode | null {
  return fixedChatPane(tree)
}
