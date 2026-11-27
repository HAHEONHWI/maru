import * as Switch from '@radix-ui/react-switch'
import { useEffect } from 'react'
import { discordPresenceStore, useDiscordPresence } from './discordPresence'
import { Group, Row } from './ui'
import { useT } from '../i18n'

export function DiscordPresenceSettings() {
  const t = useT()
  const snapshot = useDiscordPresence()
  useEffect(() => discordPresenceStore.start(), [])
  if (!snapshot.available) return null
  return (
    <Group title="Discord">
      <Row label={t('system.discord.show')} description={t('system.discord.description')}>
        <Switch.Root
          className="switch"
          checked={snapshot.enabled}
          onCheckedChange={(enabled) => {
            void discordPresenceStore.save({ enabled })
          }}
          aria-label={t('system.discord.show')}
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </Row>
    </Group>
  )
}
