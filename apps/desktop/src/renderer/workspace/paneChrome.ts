import { useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import type { PaneMoveAction } from './PaneHeader'
import { usePaneWindowMode } from './paneWindowContext'
import { findTabGroup, listTabGroups, type PaneNode } from './splitTree'
import { startTabDrag } from './tabDrag'
import { detachTab, mergePaneIntoTabs, requestDockBack, useWorkspaceState } from './workspaceStore'

const slots = new Map<string, HTMLElement>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function tabStripSlotRef(groupId: string) {
  return (element: HTMLElement | null) => {
    if (!element) return
    slots.set(groupId, element)
    notify()
    return () => {
      if (slots.get(groupId) !== element) return
      slots.delete(groupId)
      notify()
    }
  }
}

function useTabStripSlot(groupId: string | null): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => (groupId ? (slots.get(groupId) ?? null) : null),
    () => null,
  )
}

export type PaneChrome = {
  readonly inTabs: boolean
  readonly slot: HTMLElement | null
  readonly moveActions: readonly PaneMoveAction[]
  readonly onTitlePointerDown?: (event: ReactPointerEvent<HTMLElement>) => void
  readonly dockDragId?: string
}

export function usePaneChrome(pane: PaneNode, title: string): PaneChrome {
  const { tree } = useWorkspaceState()
  const { poppedOut, windowId } = usePaneWindowMode()
  const group = poppedOut ? null : findTabGroup(tree, pane.id)
  const slot = useTabStripSlot(group?.activeId === pane.id ? group.id : null)

  if (poppedOut) {
    return {
      inTabs: false,
      slot: null,
      moveActions:
        windowId && pane.kind !== 'new'
          ? [
              {
                id: 'tabs',
                label: 'Move to tabs',
                onSelect: () => requestDockBack(windowId, 'tabs'),
              },
            ]
          : [],
      dockDragId: windowId && pane.kind !== 'new' ? windowId : undefined,
    }
  }
  if (group) {
    return {
      inTabs: true,
      slot,
      moveActions:
        pane.kind === 'new'
          ? []
          : [
              { id: 'pane', label: 'Move to new pane', onSelect: () => detachTab(pane.id) },
              {
                id: 'window',
                label: 'Move to window',
                onSelect: () => detachTab(pane.id, { kind: 'window', title }),
              },
            ],
    }
  }
  if (pane.kind === 'new') return { inTabs: false, slot: null, moveActions: [] }
  return {
    inTabs: false,
    slot: null,
    moveActions: [
      { id: 'tabs', label: 'Move to tabs', onSelect: () => mergePaneIntoTabs(pane.id) },
    ],
    onTitlePointerDown:
      listTabGroups(tree).length > 0
        ? (event) =>
            startTabDrag(event, { kind: 'pane', paneId: pane.id, paneKind: pane.kind, title })
        : undefined,
  }
}
