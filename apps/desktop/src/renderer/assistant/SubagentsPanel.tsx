import { useMemo } from 'react'
import type { Subagent } from '../../shared/assistant'
import { Composer } from './Composer'
import { useAssistant, useAssistantState, useNow } from './context'
import {
  openSessionKey,
  selectActiveRun,
  selectOpenSubagent,
  selectSessionTimeline,
  selectSubagents,
} from './store'
import { StatusMark, SubagentDot, SubagentList } from './Subagents'
import { Thread } from './Thread'
import { IconButton } from './ui'

function ChildView({ subagent }: { subagent: Subagent }) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const key = subagent.sessionKey
  const running = subagent.state === 'running' || selectActiveRun(state, key) !== null
  const now = useNow(true, 60_000)
  const transcript = state.transcripts[key]
  const items = useMemo(() => selectSessionTimeline(state, key, now), [state, key, now])

  let body
  if (transcript?.status === 'ready') {
    body =
      items.length > 0 ? (
        <Thread key={key} items={items} label={`${subagent.label} conversation`} />
      ) : (
        <p className="rail-empty child-note">No messages yet.</p>
      )
  } else if (transcript?.status === 'failed') {
    body = <p className="rail-empty child-note">Couldn’t load this subagent. {transcript.error}</p>
  } else {
    body = <p className="rail-empty child-note">Loading…</p>
  }

  return (
    <div className="child-view">
      <header className="child-header">
        <IconButton
          label="Back to subagents"
          icon="chevronLeft"
          size="sm"
          onClick={() => store.dispatch({ type: 'select-subagent', sessionKey: null })}
        />
        <SubagentDot sessionKey={key} />
        <h3 className="child-title">{subagent.label}</h3>
        <StatusMark status={subagent.state} />
      </header>
      {body}
      <div className="child-composer">
        <Composer
          key={key}
          placeholder="Send follow-up with subagent."
          compact
          running={running}
          disabled={state.index.connection.kind !== 'connected'}
          onSend={(text, files) => void store.send(text, files, { sessionKey: key })}
          onAbort={() => void store.abort(key)}
        />
      </div>
    </div>
  )
}

/** The Subagents tab: the open chat's subagents, or one of them with its conversation. */
export function SubagentsPanel() {
  const state = useAssistantState()
  const subagents = selectSubagents(state, openSessionKey(state))
  const open = selectOpenSubagent(state)
  const now = useNow(
    subagents.some((subagent) => subagent.state === 'running'),
    1000,
  )
  if (open) return <ChildView subagent={open} />
  return (
    <div className="rail-scroll">
      {subagents.length === 0 ? (
        <p className="rail-empty">Subagents this chat starts show up here.</p>
      ) : (
        <SubagentList subagents={subagents} now={now} label="Subagents in this chat" />
      )}
    </div>
  )
}
