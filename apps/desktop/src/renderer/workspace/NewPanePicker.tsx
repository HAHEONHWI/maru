import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../assistant/icons'
import { openNewDocumentInPane } from '../artifacts/newDocumentPane'
import { openNewTerminal } from '../runs/newTerminal'
import { closeWorkspacePane, fillNewPaneAsBrowser, fillNewPaneAsNotes } from './workspaceStore'
import { useT, type MessageKey } from '../i18n'

const OPTIONS: ReadonlyArray<{
  id: 'terminal' | 'url' | 'document' | 'notes'
  label: MessageKey
  hint: MessageKey
  icon: IconName
}> = [
  {
    id: 'terminal',
    label: 'runs.newTerminal',
    hint: 'workspace.picker.terminalHint',
    icon: 'terminal',
  },
  { id: 'url', label: 'workspace.picker.url', hint: 'workspace.picker.urlHint', icon: 'globe' },
  {
    id: 'document',
    label: 'workspace.picker.document',
    hint: 'workspace.picker.documentHint',
    icon: 'fileText',
  },
  { id: 'notes', label: 'notes.title', hint: 'notes.pickerHint', icon: 'folder' },
]

function focusSiblingOption(current: HTMLButtonElement, key: string): void {
  const list = current.closest('.pane-new-list')
  if (!list) return
  const options = Array.from(list.querySelectorAll<HTMLButtonElement>('.pane-new-option'))
  if (options.length === 0) return
  const index = options.indexOf(current)
  if (index < 0) return
  if (key === 'ArrowDown' || key === 'ArrowRight') {
    options[(index + 1) % options.length]?.focus()
    return
  }
  if (key === 'ArrowUp' || key === 'ArrowLeft') {
    options[(index - 1 + options.length) % options.length]?.focus()
    return
  }
  if (key === 'Home') {
    options[0]?.focus()
    return
  }
  if (key === 'End') {
    options[options.length - 1]?.focus()
  }
}

function insidePickerFlow(target: EventTarget | null, pane: Element | null): boolean {
  if (!(target instanceof Element)) return true
  if (pane?.contains(target)) return true
  return Boolean(target.closest('[role="dialog"], [data-radix-popper-content-wrapper]'))
}

export function NewPanePicker({ paneId }: { paneId: string }) {
  const t = useT()
  const root = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const pane = root.current?.closest('[data-pane-id]') ?? root.current
      if (!insidePickerFlow(event.target, pane)) closeWorkspacePane(paneId)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [paneId])

  function choose(id: (typeof OPTIONS)[number]['id']): void {
    if (id === 'url') {
      fillNewPaneAsBrowser(paneId)
      return
    }
    if (id === 'notes') {
      fillNewPaneAsNotes(paneId)
      return
    }
    if (id === 'document') {
      setBusy(true)
      setFailure(null)
      void openNewDocumentInPane(paneId).then((result) => {
        if (result.ok) return
        setBusy(false)
        setFailure(result.reason)
      })
      return
    }
    setBusy(true)
    setFailure(null)
    void openNewTerminal({ intoPaneId: paneId }).then((result) => {
      if (result.ok) return
      setBusy(false)
      setFailure(result.reason)
    })
  }

  function onOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeWorkspacePane(paneId)
      return
    }
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      event.preventDefault()
      focusSiblingOption(event.currentTarget, event.key)
    }
  }

  return (
    <div ref={root} className="pane-empty pane-new-picker" aria-busy={busy || undefined}>
      <ul className="pane-new-list" aria-label={t('workspace.kind.new')}>
        {OPTIONS.map((option) => (
          <li key={option.id}>
            <button
              type="button"
              className="pane-new-option"
              disabled={busy}
              onClick={() => choose(option.id)}
              onKeyDown={onOptionKeyDown}
            >
              <span className="pane-new-option-icon" aria-hidden>
                <Icon name={option.icon} size={18} />
              </span>
              <span className="pane-new-option-text">
                <span className="pane-new-option-label">{t(option.label)}</span>
                <span className="pane-new-option-hint">{t(option.hint)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {failure && (
        <p className="runs-terminal-failure" role="alert">
          {failure}
        </p>
      )}
      <button type="button" className="pane-new-dismiss" onClick={() => closeWorkspacePane(paneId)}>
        {t('common.close')}
      </button>
    </div>
  )
}
