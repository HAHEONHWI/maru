import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MaruBridge } from '../../shared/bridge'
import { isBetaBuild, isNightlyBuild } from '../../shared/updater'
import { CleanupSettings } from '../runs/CleanupSettings'
import { WorkspacesSettings } from '../runs/WorkspacesSettings'
import '../runs/runs.css'
import { Icon, type IconName } from './icons'
import { SetupCheckSettings } from './SetupCheckSettings'
import {
  ACCENTS,
  appearanceStore,
  isHexColor,
  type ThemePreference,
  type WindowMaterial,
} from './settings'
import type { SettingsSection } from './Sidebar'
import { usePortalContainer } from './context'
import { revealSelectedTab } from './settingsTabStrip'
import { ChatDefaults } from './ChatDefaults'
import { ServerDefaults } from './ServerDefaults'
import { ConnectionSettings } from './ConnectionSettings'
import type { ConnectionApi } from '../../shared/connection'
import { useAssistantState } from './context'
import { MemorySettings } from './MemorySettings'
import { NotificationsSettings } from './NotificationsSettings'
import { AccountSettings } from './AccountSettings'
import { DevicesSettings } from './DevicesSettings'
import { ImportSettings } from './ImportSettings'
import { importApi } from './fakeImport'
import { useServerDevices } from './useServerDevices'
import { ConnectorsSettings } from './ConnectorsSettings'
import { useServerConnectors, useServerConnectorsApi } from './useServerConnectors'
import { ScheduleEditorInline } from './ScheduleEditor'
import { UpdateSettings } from './UpdateSettings'
import { Group, IconButton, Row } from './ui'

const THEMES: { id: ThemePreference; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const MATERIALS: { id: WindowMaterial; label: string }[] = [
  { id: 'solid', label: 'Solid' },
  { id: 'transparent', label: 'Transparent' },
]

const SECTIONS: {
  id: SettingsSection
  label: string
  icon: IconName
}[] = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'notifications', label: 'Notifications', icon: 'inbox' },
  { id: 'connection', label: 'Connection', icon: 'globe' },
  { id: 'account', label: 'Account', icon: 'bolt' },
  { id: 'memory', label: 'Memory', icon: 'file' },
  { id: 'briefings', label: 'Briefings', icon: 'clock' },
  { id: 'workspaces', label: 'Workspaces', icon: 'terminal' },
  { id: 'devices', label: 'Devices', icon: 'computer' },
  { id: 'import', label: 'Import', icon: 'download' },
  { id: 'connectors', label: 'Connectors', icon: 'share' },
  { id: 'setup', label: 'Setup check', icon: 'shield' },
  { id: 'cleanup', label: 'Cleanup', icon: 'tool' },
  { id: 'usage', label: 'Usage', icon: 'usage' },
]

function isSection(value: string): value is SettingsSection {
  return SECTIONS.some((section) => section.id === value)
}

function isTheme(value: string): value is ThemePreference {
  return THEMES.some((theme) => theme.id === value)
}

function isMaterial(value: string): value is WindowMaterial {
  return MATERIALS.some((material) => material.id === value)
}

function AccentPicker() {
  const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get)
  const [draft, setDraft] = useState(appearance.accent)
  const current = appearance.accent.toLowerCase()
  return (
    <div className="accent-picker">
      <RadioGroup.Root
        className="swatches"
        aria-label="Accent color"
        orientation="horizontal"
        value={ACCENTS.some((accent) => accent.value === current) ? current : ''}
        onValueChange={(accent) => {
          setDraft(accent)
          appearanceStore.set({ ...appearance, accent })
        }}
      >
        {ACCENTS.map((accent) => (
          <RadioGroup.Item
            key={accent.value}
            value={accent.value}
            className="swatch"
            aria-label={accent.name}
            style={{ background: accent.value }}
          />
        ))}
      </RadioGroup.Root>
      <input
        className="hex-input"
        aria-label="Custom accent hex"
        spellCheck={false}
        maxLength={7}
        value={draft}
        aria-invalid={!isHexColor(draft)}
        onChange={(event) => {
          const value = event.target.value.trim()
          setDraft(value)
          if (isHexColor(value)) appearanceStore.set({ ...appearance, accent: value.toLowerCase() })
        }}
      />
    </div>
  )
}

function AboutBuildLabel({ versions }: { versions: MaruBridge['versions'] | null }) {
  const [appVersion, setAppVersion] = useState<string | null>(null)

  useEffect(() => {
    const api = window.maru?.updater
    if (!api) return
    let live = true
    void api.get().then((snapshot) => {
      if (live) setAppVersion(snapshot.currentVersion)
    })
    const stop = api.onChange((snapshot) => {
      if (live) setAppVersion(snapshot.currentVersion)
    })
    return () => {
      live = false
      stop()
    }
  }, [])

  const nightlyBuild = appVersion !== null && isNightlyBuild(appVersion)
  const betaBuild = appVersion !== null && isBetaBuild(appVersion)
  const versionDescription = nightlyBuild
    ? 'Nightly build from the main branch feed, not a tagged release.'
    : betaBuild
      ? 'Beta build from the Beta feed, not a tagged release.'
      : 'Installed desktop app version.'
  const versionLabel = appVersion
    ? nightlyBuild
      ? `${appVersion} · Nightly build`
      : betaBuild
        ? `${appVersion} · Beta build`
        : appVersion
    : 'Browser preview'

  return (
    <Group title="About">
      <Row label="Version" description={versionDescription}>
        <span className="settings-value">{versionLabel}</span>
      </Row>
      <Row label="Copyright" description="MIT licensed. Holder matches LICENSE.">
        <span className="settings-value">Geunyoung Chae (chaeyn)</span>
      </Row>
      <Row label="Runtime" description="Versions bundled with this desktop build.">
        <span className="settings-value">
          {versions
            ? `Electron ${versions.electron} · Chrome ${versions.chrome}`
            : 'Browser preview'}
        </span>
      </Row>
    </Group>
  )
}

function General({ versions }: { versions: MaruBridge['versions'] | null }) {
  const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get)
  return (
    <>
      <Group title="Appearance">
        <Row label="Theme" description="Follow the system setting or pick one.">
          <RadioGroup.Root
            className="segmented"
            aria-label="Theme"
            orientation="horizontal"
            value={appearance.theme}
            onValueChange={(theme) => {
              if (isTheme(theme)) appearanceStore.set({ ...appearance, theme })
            }}
          >
            {THEMES.map((theme) => (
              <RadioGroup.Item key={theme.id} value={theme.id} className="segment">
                {theme.label}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </Row>
        <Row
          label="Transparency"
          description="Solid is opaque. Transparent frosts the sidebar, title bar, and activity rail on macOS."
        >
          <RadioGroup.Root
            className="segmented"
            aria-label="Transparency"
            orientation="horizontal"
            value={appearance.material}
            onValueChange={(material) => {
              if (isMaterial(material)) appearanceStore.set({ ...appearance, material })
            }}
          >
            {MATERIALS.map((material) => (
              <RadioGroup.Item key={material.id} value={material.id} className="segment">
                {material.label}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </Row>
        <Row
          label="Accent"
          description="Focus rings, selection, the send button, and the open chat."
        >
          <AccentPicker />
        </Row>
      </Group>
      <ChatDefaults />
      <ServerDefaults />
      <UpdateSettings />
      <AboutBuildLabel versions={versions} />
    </>
  )
}

function Usage() {
  return (
    <Group title="This month">
      <Row label="Tokens" description="Per-agent token use, once the server reports it.">
        <span className="settings-value">Not available yet</span>
      </Row>
    </Group>
  )
}

function BriefingsSettings() {
  const state = useAssistantState()
  const routines = state.index.routines
    .filter((routine) => routine.backend !== 'maru-server')
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <section className="settings-group" aria-labelledby="briefings-schedules-title">
      <h4 className="settings-group-title" id="briefings-schedules-title">
        Routine schedules
      </h4>
      <p className="settings-lede">
        Each routine gets the editor that fits its schedule: days and times for weekly routines
        (saved as cron in the routine&apos;s time zone, alert-style routines can have several
        times), an interval for repeating routines, and a date and time for one-time routines.
        System jobs such as the heartbeat are shown but not edited here.
      </p>
      {routines.length === 0 ? (
        <div className="settings-card">
          <p className="settings-empty">No routines yet.</p>
        </div>
      ) : (
        <div className="briefing-schedule-list">
          {routines.map((routine) => (
            <ScheduleEditorInline
              key={`${routine.id}:${routine.cronExpr ?? ''}:${routine.tz ?? ''}`}
              routine={routine}
            />
          ))}
        </div>
      )}
    </section>
  )
}

type Props = {
  section: SettingsSection
  versions: MaruBridge['versions'] | null
  connection: ConnectionApi | null
  onSectionChange(section: SettingsSection): void
  onClose(): void
}

export function SettingsModal({ section, versions, connection, onSectionChange, onClose }: Props) {
  const container = usePortalContainer()
  const tabsRef = useRef<HTMLDivElement>(null)
  const devices = useServerDevices()
  const serverPaired = devices.state !== 'off'
  const connectorsApi = useServerConnectorsApi()
  const connectorsShown = useServerConnectors(connectorsApi).state !== 'off'
  const agents = useAssistantState().index.agents
  const serverOnly = agents.every((agent) => agent.backend === 'maru-server')
  const sections = SECTIONS.filter(
    (candidate) =>
      ((candidate.id !== 'devices' && candidate.id !== 'import') || serverPaired) &&
      (candidate.id !== 'connectors' || connectorsShown) &&
      (candidate.id !== 'briefings' || !serverOnly),
  )
  const shown = sections.some((candidate) => candidate.id === section) ? section : 'general'
  useLayoutEffect(() => {
    const list = tabsRef.current
    if (!list) return
    const reveal = () => revealSelectedTab(list)
    reveal()
    window.addEventListener('resize', reveal)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal)
    observer?.observe(list)
    return () => {
      window.removeEventListener('resize', reveal)
      observer?.disconnect()
    }
  }, [shown])
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal" aria-describedby={undefined}>
            <Tabs.Root
              className="modal-tabs"
              orientation="vertical"
              value={shown}
              onValueChange={(value) => isSection(value) && onSectionChange(value)}
            >
              <div className="modal-nav">
                <Dialog.Title className="modal-nav-title">Settings</Dialog.Title>
                <Tabs.List ref={tabsRef} className="modal-nav-list" aria-label="Settings sections">
                  {sections.map((candidate) => (
                    <Tabs.Trigger
                      key={candidate.id}
                      value={candidate.id}
                      className="modal-nav-item"
                    >
                      <Icon name={candidate.icon} />
                      {candidate.label}
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
              </div>
              {sections.map((candidate) => (
                <Tabs.Content key={candidate.id} value={candidate.id} className="modal-body">
                  <header className="modal-header">
                    <h3 className="modal-title">{candidate.label}</h3>
                    <Dialog.Close asChild>
                      <IconButton label="Close settings" icon="close" iconSize={16} />
                    </Dialog.Close>
                  </header>
                  {candidate.id === 'general' && <General versions={versions} />}
                  {candidate.id === 'notifications' && <NotificationsSettings />}
                  {candidate.id === 'connection' && <ConnectionSettings api={connection} />}
                  {candidate.id === 'account' && (
                    <AccountSettings onOpenConnection={() => onSectionChange('connection')} />
                  )}
                  {candidate.id === 'memory' && <MemorySettings />}
                  {candidate.id === 'briefings' && <BriefingsSettings />}
                  {candidate.id === 'workspaces' && <WorkspacesSettings />}
                  {candidate.id === 'devices' && (
                    <DevicesSettings connection={connection?.maruServer ?? null} />
                  )}
                  {candidate.id === 'import' && (
                    <ImportSettings
                      api={importApi()}
                      bots={agents.map((agent) => ({ id: agent.id, name: agent.name }))}
                      devices={devices}
                    />
                  )}
                  {candidate.id === 'connectors' && <ConnectorsSettings api={connectorsApi} />}
                  {candidate.id === 'setup' && <SetupCheckSettings />}
                  {candidate.id === 'cleanup' && <CleanupSettings />}
                  {candidate.id === 'usage' && <Usage />}
                </Tabs.Content>
              ))}
            </Tabs.Root>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
