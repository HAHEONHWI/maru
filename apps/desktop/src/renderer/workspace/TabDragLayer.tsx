import type { CSSProperties } from 'react'
import { Icon } from '../assistant/icons'
import { KIND_ICON } from './paneLabel'
import { tabGroupBodyElement, tabStripElement, useTabDrag, type TabDropTarget } from './tabDrag'
import { useT } from '../i18n'

const GHOST_ROOM = 240

type Box = { left: number; top: number; width?: number; height: number }

function insertionBox(groupId: string, index: number): Box | null {
  const strip = tabStripElement(groupId)
  const list = strip?.querySelector('.workspace-tab-list')
  if (!strip || !list) return null
  const bounds = list.getBoundingClientRect()
  const tabs = [...list.querySelectorAll('.workspace-tab[data-tab-id]')].map((tab) =>
    tab.getBoundingClientRect(),
  )
  const before = tabs[index]
  const after = tabs[index - 1]
  const x = before ? before.left : after ? after.right : bounds.left
  const rect = strip.getBoundingClientRect()
  return {
    left: Math.min(Math.max(x, bounds.left), bounds.right),
    top: rect.top,
    height: rect.height,
  }
}

function edgeBox(target: Extract<TabDropTarget, { kind: 'edge' }>): Box | null {
  const rect = tabGroupBodyElement(target.groupId)?.getBoundingClientRect()
  if (!rect) return null
  const half = { width: rect.width / 2, height: rect.height / 2 }
  if (target.direction === 'row') {
    return {
      left: target.side === 'before' ? rect.left : rect.left + half.width,
      top: rect.top,
      width: half.width,
      height: rect.height,
    }
  }
  return {
    left: rect.left,
    top: target.side === 'before' ? rect.top : rect.top + half.height,
    width: rect.width,
    height: half.height,
  }
}

function boxStyle(box: Box): CSSProperties {
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

export function TabDragLayer() {
  const t = useT()
  const drag = useTabDrag()
  if (!drag) return null
  const { source, target } = drag
  const insertion = target?.kind === 'strip' ? insertionBox(target.groupId, target.index) : null
  const edge = target?.kind === 'edge' ? edgeBox(target) : null

  return (
    <div className="workspace-drag-layer" aria-hidden>
      {edge ? <div className="workspace-drop-edge" style={boxStyle(edge)} /> : null}
      {insertion ? <div className="workspace-tab-insert" style={boxStyle(insertion)} /> : null}
      {source.kind === 'popout' ? null : (
        <div
          className="workspace-tab-ghost"
          data-target={target?.kind}
          data-flip={drag.x > window.innerWidth - GHOST_ROOM || undefined}
          style={{
            left: Math.min(Math.max(drag.x, 0), window.innerWidth),
            top: Math.min(Math.max(drag.y, 0), window.innerHeight),
          }}
        >
          <Icon name={KIND_ICON[source.paneKind]} size={14} />
          <span className="workspace-tab-title">{source.title}</span>
          {target?.kind === 'window' ? (
            <span className="workspace-tab-ghost-hint">{t('workspace.newWindow')}</span>
          ) : null}
        </div>
      )}
    </div>
  )
}
