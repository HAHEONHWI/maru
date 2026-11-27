import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Switch from '@radix-ui/react-switch'
import { useCallback, useEffect, useState } from 'react'
import {
  describeUpdateStatus,
  isBetaBuild,
  isNightlyBuild,
  isUpdateChannel,
  type UpdateChannel,
  type UpdaterSettings,
  type UpdaterSnapshot,
} from '../../shared/updater'
import { Group, Row } from './ui'
import { t, useT, type MessageKey } from '../i18n'

const CHANNELS: { id: UpdateChannel; label: MessageKey }[] = [
  { id: 'stable', label: 'system.updates.channel.stable' },
  { id: 'beta', label: 'system.updates.channel.beta' },
  { id: 'nightly', label: 'system.updates.channel.nightly' },
]

function channelDescription(channel: UpdateChannel): string {
  switch (channel) {
    case 'nightly':
      return t('system.updates.channelDescription.nightly')
    case 'beta':
      return t('system.updates.channelDescription.beta')
    case 'stable':
      return t('system.updates.channelDescription.stable')
  }
}

export function UpdateSettings() {
  const t = useT()
  const [snapshot, setSnapshot] = useState<UpdaterSnapshot | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const api = window.maru?.updater
    if (!api) return
    let live = true
    void api.get().then((value) => {
      if (live) setSnapshot(value)
    })
    const stop = api.onChange((value) => {
      if (live) setSnapshot(value)
    })
    return () => {
      live = false
      stop()
    }
  }, [])

  const save = useCallback(
    async (patch: Partial<UpdaterSettings>) => {
      if (!snapshot || !window.maru?.updater) return
      const next = { ...snapshot.settings, ...patch }
      setSnapshot({ ...snapshot, settings: next })
      try {
        const settings = await window.maru.updater.saveSettings(next)
        setSnapshot((current) => (current ? { ...current, settings } : current))
      } catch {
        setSnapshot(await window.maru.updater.get())
      }
    },
    [snapshot],
  )

  const check = useCallback(async () => {
    if (!window.maru?.updater) return
    setBusy(true)
    try {
      setSnapshot(await window.maru.updater.check())
    } finally {
      setBusy(false)
    }
  }, [])

  if (!window.maru?.updater) {
    return (
      <Group title={t('system.updates.title')}>
        <Row label={t('system.updates.desktop')} description={t('system.updates.needsPackaged')}>
          <span className="settings-value">{t('system.updates.unavailable')}</span>
        </Row>
      </Group>
    )
  }

  if (!snapshot) {
    return (
      <Group title={t('system.updates.title')}>
        <p className="settings-value">{t('common.loading')}</p>
      </Group>
    )
  }

  const disabled = snapshot.status.kind === 'disabled'
  const statusText = describeUpdateStatus(snapshot.status)
  const nightlyBuild = isNightlyBuild(snapshot.currentVersion)
  const betaBuild = isBetaBuild(snapshot.currentVersion)

  return (
    <Group title={t('system.updates.title')}>
      {nightlyBuild ? (
        <Row
          label={t('system.updates.build')}
          description={t('system.updates.nightlyBuildDescription')}
        >
          <span className="settings-value">{t('system.updates.nightlyBuild')}</span>
        </Row>
      ) : null}
      {betaBuild ? (
        <Row
          label={t('system.updates.build')}
          description={t('system.updates.betaBuildDescription')}
        >
          <span className="settings-value">{t('system.updates.betaBuild')}</span>
        </Row>
      ) : null}
      <Row
        label={t('system.updates.channel')}
        description={channelDescription(snapshot.settings.channel)}
      >
        <RadioGroup.Root
          className="segmented"
          aria-label={t('system.updates.channelAria')}
          orientation="horizontal"
          value={snapshot.settings.channel}
          onValueChange={(value) => {
            if (isUpdateChannel(value)) void save({ channel: value })
          }}
        >
          {CHANNELS.map((channel) => (
            <RadioGroup.Item
              key={channel.id}
              value={channel.id}
              className="segment"
              disabled={disabled}
            >
              {t(channel.label)}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </Row>
      <Row label={t('system.updates.auto')} description={t('system.updates.autoDescription')}>
        <Switch.Root
          className="switch"
          checked={snapshot.settings.autoCheck}
          disabled={disabled}
          onCheckedChange={(autoCheck) => void save({ autoCheck })}
          aria-label={t('system.updates.autoAria')}
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </Row>
      <Row
        label={t('system.updates.manual')}
        description={
          disabled
            ? statusText
            : t('system.updates.installedVersion', { version: snapshot.currentVersion })
        }
      >
        <div className="update-settings-actions">
          <button
            type="button"
            className="text-button"
            disabled={busy || disabled}
            onClick={() => void check()}
          >
            {t('system.updates.check')}
          </button>
          <p className="status-line" role="status">
            {busy ? t('system.updates.status.checking') : statusText}
          </p>
        </div>
      </Row>
    </Group>
  )
}
