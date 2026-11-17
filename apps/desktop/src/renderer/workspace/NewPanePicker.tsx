import type { KeyboardEvent } from 'react'
import { useAssistant } from '../assistant/context'
import { Icon, type IconName } from '../assistant/icons'
import { requestLaunch } from '../runs/launchRequests'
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

/**
 * Fresh-split picker (spec 0013). Esc closes the pane via the workspace keyboard.
 * Arrow keys move between options after ⌘T / Ctrl+T focuses the first one (#191).
 */
export function NewPanePicker({ paneId }: { paneId: string }) {
  const { store } = useAssistant()

  function choose(id: (typeof OPTIONS)[number]['id']): void {
    if (id === 'chat') {
      fillNewPaneAsChat(paneId)
      return
    }
    if (id === 'url') {
      fillNewPaneAsBrowser(paneId)
      return
    }
    // Keep this pane focused as `new` so openSessionInPane fills it.
    store.dispatch({ type: 'rail-open', open: true })
    store.dispatch({ type: 'rail-tab', tab: 'runs' })
    requestLaunch(id === 'terminal' ? 'terminal' : 'run')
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
    <div className="pane-empty pane-new-picker">
      <ul className="pane-new-list" aria-label="New pane">
        {OPTIONS.map((option) => (
          <li key={option.id}>
            <button
              type="button"
              className="pane-new-option"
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
      <button type="button" className="pane-new-dismiss" onClick={() => closeWorkspacePane(paneId)}>
        Close
      </button>
    </div>
  )
}
