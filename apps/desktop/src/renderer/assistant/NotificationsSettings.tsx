import * as Switch from '@radix-ui/react-switch'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { useAssistantState } from './context'
import {
  notificationSettingsStore,
  setAgentMuted,
  useNotificationSettings,
} from './notificationPrefs'
import { selectAgents } from './store'
import { Group, Row } from './ui'

function Toggle({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange(checked: boolean): void
}) {
  return (
    <Switch.Root
      className="switch"
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      aria-label={label}
    >
      <Switch.Thumb className="switch-thumb" />
    </Switch.Root>
  )
}

function BotMuteRow({
  agent,
  muted,
  disabled,
}: {
  agent: Agent
  muted: boolean
  disabled: boolean
}) {
  const name = useResolvedAppearance(agent.id, agent.name).displayName
  return (
    <Row
      label={name}
      description={
        muted
          ? 'No notifications. Its unread badge still counts.'
          : 'Notifies about its replies and Workers.'
      }
    >
      <Toggle
        label={`Mute ${name}`}
        checked={muted}
        disabled={disabled}
        onChange={(next) => void setAgentMuted(agent.id, next)}
      />
    </Row>
  )
}

export function NotificationsSettings() {
  const settings = useNotificationSettings()
  const agents = selectAgents(useAssistantState())
  const off = !settings.enabled
  const save = (patch: Partial<typeof settings>) =>
    void notificationSettingsStore.save({ ...settings, ...patch })

  return (
    <>
      <Group title="Notifications">
        <Row
          label="Show notifications"
          description="When a bot finishes a reply, a Worker finishes or fails, or a bot needs your input. The chat you are looking at stays quiet."
        >
          <Toggle
            label="Show notifications"
            checked={settings.enabled}
            onChange={(enabled) => save({ enabled })}
          />
        </Row>
        <Row
          label="Play a sound"
          description="The system notification sound. Focus and Do Not Disturb still apply."
        >
          <Toggle
            label="Play a sound"
            checked={settings.sound}
            disabled={off}
            onChange={(sound) => save({ sound })}
          />
        </Row>
        <Row
          label="Show message preview"
          description="The first line of the reply. Off shows only “New message”."
        >
          <Toggle
            label="Show message preview"
            checked={settings.preview}
            disabled={off}
            onChange={(preview) => save({ preview })}
          />
        </Row>
      </Group>
      <Group title="Mute bots">
        {agents.length === 0 ? (
          <p className="settings-empty">No bots yet. Connect to Maru Server first.</p>
        ) : (
          agents.map((agent) => (
            <BotMuteRow
              key={agent.id}
              agent={agent}
              muted={settings.mutedAgents.includes(agent.id)}
              disabled={off}
            />
          ))
        )}
      </Group>
    </>
  )
}
