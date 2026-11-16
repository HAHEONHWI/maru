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

/**
 * Fresh-split picker (spec 0013). Esc closes the pane via the workspace keyboard.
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

  return (
    <div className="pane-empty pane-new-picker">
      <ul className="pane-new-list">
        {OPTIONS.map((option) => (
          <li key={option.id}>
            <button type="button" className="pane-new-option" onClick={() => choose(option.id)}>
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
