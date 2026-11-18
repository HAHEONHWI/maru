import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../assistant/icons'
import { requestNewRun } from '../runs/launchRequests'
import { openNewTerminal } from '../runs/newTerminal'
import { closeWorkspacePane, fillNewPaneAsBrowser, fillNewPaneAsChat } from './workspaceStore'

const OPTIONS: ReadonlyArray<{
  id: 'chat' | 'terminal' | 'run' | 'url'
  label: string
  hint: string
  icon: IconName
}> = [
  { id: 'chat', label: 'Chat', hint: 'Empty chat pane', icon: 'chat' },
  { id: 'terminal', label: 'New terminal', hint: 'Open a shell', icon: 'terminal' },
  { id: 'run', label: 'Open run', hint: 'Start or pick a run', icon: 'bolt' },
  { id: 'url', label: 'Open URL', hint: 'Browse in a pane', icon: 'globe' },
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

/** Pointer targets that belong to the picker's flow even though they sit outside its pane. */
function insidePickerFlow(target: EventTarget | null, pane: Element | null): boolean {
  if (!(target instanceof Element)) return true
  if (pane?.contains(target)) return true
  return Boolean(target.closest('[role="dialog"], [data-radix-popper-content-wrapper]'))
}

/**
 * The New pane picker (spec 0013, #246). It stands in for the new pane: a
 * choice replaces it in place, and Esc or a click outside removes it. It never
 * opens or closes the sidebar or the right rail.
 * Arrow keys move between options after ⌘T / Ctrl+T focuses the first one (#191).
 */
export function NewPanePicker({ paneId }: { paneId: string }) {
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
    if (id === 'chat') {
      fillNewPaneAsChat(paneId)
      return
    }
    if (id === 'url') {
      fillNewPaneAsBrowser(paneId)
      return
    }
    if (id === 'run') {
      requestNewRun({ intoPaneId: paneId })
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

  function onPickerKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closeWorkspacePane(paneId)
  }

  function onOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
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
    <div
      ref={root}
      className="pane-empty pane-new-picker"
      onKeyDown={onPickerKeyDown}
      aria-busy={busy || undefined}
    >
      <ul className="pane-new-list" aria-label="New pane">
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
                <span className="pane-new-option-label">{option.label}</span>
                <span className="pane-new-option-hint">{option.hint}</span>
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
        Close
      </button>
    </div>
  )
}
