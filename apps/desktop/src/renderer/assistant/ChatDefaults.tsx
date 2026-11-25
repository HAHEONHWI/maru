import { Group } from './ui'

export function ChatDefaults() {
  return (
    <Group title="New chats">
      <p className="settings-lede">
        Model and effort for a new chat are set in Settings → Models. The composer can override them
        for one conversation.
      </p>
    </Group>
  )
}
