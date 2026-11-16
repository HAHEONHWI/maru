import type { ComponentType } from 'react'
import {
  parseSessionKey,
  type SessionKey,
  type SessionKind,
  type SessionRef,
} from '../../shared/runs'
import { NewRunDialog, NewTerminalDialog } from './LaunchDialogs'
import { RunsSection } from './RunsSection'
import { RunTerminal } from './RunTerminal'
import { ShellTerminal } from './ShellTerminal'
import { TerminalsSection } from './TerminalsSection'
import { setOpenSession, useOpenSession } from './useRuns'

const SESSION_VIEW: Record<
  SessionKind,
  ComponentType<{ sessionKey: SessionKey; sessionRef: SessionRef }>
> = {
  run: RunTerminal,
  term: ShellTerminal,
}

/** Terminals and runs, then one of them full height, sized for the assistant panel's right rail. */
export function RunsPanel() {
  const openKey = useOpenSession()
  if (!window.maru?.runs) {
    return <p className="runs-note">Background runs need the desktop app.</p>
  }
  const openRef = openKey && parseSessionKey(openKey)
  if (!openKey || !openRef) {
    return (
      <div className="runs-panel">
        <div className="runs-toolbar">
          <NewTerminalDialog />
          <NewRunDialog />
        </div>
        <TerminalsSection onOpen={setOpenSession} />
        <RunsSection onOpen={setOpenSession} />
      </div>
    )
  }
  const View = SESSION_VIEW[openRef.kind]
  return (
    <div className="runs-panel">
      <button type="button" className="runs-button runs-back" onClick={() => setOpenSession(null)}>
        ← All runs and terminals
      </button>
      <View key={openKey} sessionKey={openKey} sessionRef={openRef} />
    </div>
  )
}
