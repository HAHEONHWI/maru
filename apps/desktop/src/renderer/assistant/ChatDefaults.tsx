import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  controlAccess,
  DEFAULT_CHOICE,
  isPermissionMode,
  modelName,
  PERMISSION_COPY,
  permissionItems,
  thinkingLabel,
  thinkingLevelsFor,
  type Availability,
} from '../../shared/session-settings'
import { ChoiceMenu, FullAccessDialog } from './ChatControls'
import { useAssistant, useAssistantState } from './context'
import { chatDefaultsStore } from './settings'
import { Group, Row } from './ui'
import { modelListStatus, type Loaded } from './useChatControls'

/** Settings → General: what each new chat starts with. */
export function ChatDefaults() {
  const { store } = useAssistant()
  const state = useAssistantState()
  const defaults = useSyncExternalStore(chatDefaultsStore.subscribe, chatDefaultsStore.get)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  // Bumped by Retry, which also asks the Gateway to rebuild its model catalog.
  const [attempt, setAttempt] = useState({ count: 0, refresh: false })
  const [confirming, setConfirming] = useState(false)
  const connection = state.index.connection
  const access = controlAccess(connection)
  const agent = state.index.agents.find((candidate) => candidate.isDefault) ?? state.index.agents[0]
  const agentId = agent?.id ?? null
  const connected = connection.kind === 'connected'

  useEffect(() => {
    if (!agentId || !connected) return
    let live = true
    const target = attempt.refresh
      ? { agentId, sessionKey: null, refresh: true }
      : { agentId, sessionKey: null }
    store.controls(target).then(
      (next) => live && setLoaded({ status: 'ready', view: next, saving: false }),
      (failure: unknown) =>
        live &&
        setLoaded({
          status: 'failed',
          error: failure instanceof Error ? failure.message : String(failure),
        }),
    )
    return () => {
      live = false
    }
  }, [store, agentId, connected, attempt])

  const update = (patch: Partial<typeof defaults>) =>
    chatDefaultsStore.set({ ...defaults, ...patch })
  const loading = { ok: false as const, reason: 'Loading models from the Gateway…' }
  const view = loaded.status === 'ready' ? loaded.view : null
  const levels = view ? thinkingLevelsFor(view, defaults.model ?? view.defaults.model) : []
  const retry = () => {
    setLoaded({ status: 'loading' })
    setAttempt((previous) => ({ count: previous.count + 1, refresh: true }))
  }
  const status = modelListStatus(loaded, retry)
  let modelAvailability: Availability = access.model
  if (access.model.ok && !view && status?.tone !== 'error') modelAvailability = loading

  return (
    <Group title="New chats">
      <Row
        label="Permissions"
        description="What a new chat may do. Change it per chat from the composer."
      >
        <ChoiceMenu
          name="Default permissions"
          icon="shield"
          text={
            defaults.permissionMode
              ? PERMISSION_COPY[defaults.permissionMode].label
              : 'Default permissions'
          }
          tone={defaults.permissionMode === 'full' ? 'warning' : undefined}
          availability={{ ok: true }}
          items={permissionItems(null, access.fullAccess)}
          value={defaults.permissionMode ?? DEFAULT_CHOICE}
          align="end"
          side="bottom"
          onSelect={(id) => {
            if (id === 'full') setConfirming(true)
            else update({ permissionMode: isPermissionMode(id) ? id : null })
          }}
        />
      </Row>
      <Row label="Model" description="The model a new chat starts on.">
        <ChoiceMenu
          name="Default model"
          text={
            view && defaults.model ? modelName(view, defaults.model) : (defaults.model ?? 'Default')
          }
          tone={status?.tone === 'error' ? 'warning' : undefined}
          availability={modelAvailability}
          status={status}
          items={[
            { id: DEFAULT_CHOICE, label: 'Default', detail: 'Each agent’s own model' },
            ...(view?.models ?? []).map((option) => ({
              id: option.ref,
              label: option.name,
              disabledReason: option.unavailable,
            })),
          ]}
          value={defaults.model ?? DEFAULT_CHOICE}
          align="end"
          side="bottom"
          onSelect={(id) => update({ model: id || null })}
        />
      </Row>
      <Row label="Reasoning effort" description="How long a new chat thinks before it answers.">
        <ChoiceMenu
          name="Default reasoning effort"
          text={defaults.thinkingLevel ? thinkingLabel(defaults.thinkingLevel) : 'Default'}
          availability={!access.thinking.ok ? access.thinking : view ? access.thinking : loading}
          items={[
            { id: DEFAULT_CHOICE, label: 'Default', detail: 'Each model’s own default' },
            ...levels.map((level) => ({ id: level.id, label: thinkingLabel(level.id) })),
          ]}
          value={defaults.thinkingLevel ?? DEFAULT_CHOICE}
          align="end"
          side="bottom"
          onSelect={(id) => update({ thinkingLevel: id || null })}
        />
      </Row>
      <FullAccessDialog
        open={confirming}
        subject="new chats"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          update({ permissionMode: 'full' })
        }}
      />
    </Group>
  )
}
