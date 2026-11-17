import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Switch from '@radix-ui/react-switch'
import { useCallback, useEffect, useState } from 'react'
import {
  describeUpdateStatus,
  isDevelopmentBuild,
  isUpdateChannel,
  type UpdateChannel,
  type UpdaterSettings,
  type UpdaterSnapshot,
} from '../../shared/updater'
import { Group, Row } from './ui'

const CHANNELS: { id: UpdateChannel; label: string }[] = [
  { id: 'stable', label: 'Stable' },
  { id: 'development', label: 'Development' },
]

export function UpdateSettings() {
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
      <Group title="Updates">
        <Row label="Desktop updates" description="Needs the packaged desktop app.">
          <span className="settings-value">Unavailable in the browser preview</span>
        </Row>
      </Group>
    )
  }

  if (!snapshot) {
    return (
      <Group title="Updates">
        <p className="settings-value">Loading…</p>
      </Group>
    )
  }

  const disabled = snapshot.status.kind === 'disabled'
  const statusText = describeUpdateStatus(snapshot.status)
  const developmentBuild = isDevelopmentBuild(snapshot.currentVersion)
  const channelDescription =
    snapshot.settings.channel === 'development'
      ? 'Follows signed builds from main on the public development feed.'
      : 'Follows tagged releases. Switching back from Development waits for the next stable release.'

  return (
    <Group title="Updates">
      {developmentBuild ? (
        <Row
          label="Build"
          description="This install came from the development feed (main), not a tagged release."
        >
          <span className="settings-value">Development build</span>
        </Row>
      ) : null}
      <Row label="Channel" description={channelDescription}>
        <RadioGroup.Root
          className="segmented"
          aria-label="Update channel"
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
              {channel.label}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </Row>
      <Row
        label="Check automatically"
        description="Look for a newer build on the public release host on launch and every few hours."
      >
        <Switch.Root
          className="switch"
          checked={snapshot.settings.autoCheck}
          disabled={disabled}
          onCheckedChange={(autoCheck) => void save({ autoCheck })}
          aria-label="Check for updates automatically"
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </Row>
      <Row
        label="Manual check"
        description={
          disabled
            ? statusText
            : `Installed version ${snapshot.currentVersion}. Uses releases.maru.chaeyn.com.`
        }
      >
        <div className="update-settings-actions">
          <button
            type="button"
            className="text-button"
            disabled={busy || disabled}
            onClick={() => void check()}
          >
            Check for updates
          </button>
          <p className="status-line" role="status">
            {busy ? 'Checking for updates…' : statusText}
          </p>
        </div>
      </Row>
    </Group>
  )
}
