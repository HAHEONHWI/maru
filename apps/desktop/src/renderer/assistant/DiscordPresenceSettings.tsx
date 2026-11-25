import * as Switch from '@radix-ui/react-switch'
import { useEffect } from 'react'
import { discordPresenceStore, useDiscordPresence } from './discordPresence'
import { Group, Row } from './ui'

export function DiscordPresenceSettings() {
  const snapshot = useDiscordPresence()
  useEffect(() => discordPresenceStore.start(), [])
  if (!snapshot.available) return null
  return (
    <Group title="Discord">
      <Row
        label="Show Maru on Discord"
        description="Shows Working with Maru Bots on your Discord profile, with Working or Idle. Bot names and messages are not included."
      >
        <Switch.Root
          className="switch"
          checked={snapshot.enabled}
          onCheckedChange={(enabled) => {
            void discordPresenceStore.save({ enabled })
          }}
          aria-label="Show Maru on Discord"
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </Row>
    </Group>
  )
}
