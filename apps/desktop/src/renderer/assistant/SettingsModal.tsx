import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MaruBridge } from '../../shared/bridge'
import { isBetaBuild } from '../../shared/updater'
import { CleanupSettings } from '../runs/CleanupSettings'
import { MediaSizeSettings } from '../runs/MediaSizeSettings'
import { WorkspacesSettings } from '../runs/WorkspacesSettings'
import '../runs/runs.css'
import { Icon, type IconName } from './icons'
import { MacComputerSettings } from './MacComputerSettings'
import { SetupCheckSettings } from './SetupCheckSettings'
import {
  ACCENTS,
  appearanceStore,
  isHexColor,
  type ThemePreference,
  type WindowMaterial,
} from './settings'
import type { SettingsSection } from './Sidebar'
import { useAssistantState, usePortalContainer } from './context'
import { revealSelectedTab } from './settingsTabStrip'
import { ServerDefaults } from './ServerDefaults'
import { ConnectionSettings } from './ConnectionSettings'
import type { ConnectionApi } from '../../shared/connection'
import { MemorySettings } from './MemorySettings'
import { NotesSettings } from '../notes/NotesSettings'
import { NotificationsSettings } from './NotificationsSettings'
import { AccountSettings } from './AccountSettings'
import { DevicesSettings } from './DevicesSettings'
import { ImportSettings } from './ImportSettings'
import { importApi } from './fakeImport'
import { useServerDevices } from './useServerDevices'
import { ConnectorsSettings } from './ConnectorsSettings'
import { useServerConnectors, useServerConnectorsApi } from './useServerConnectors'
import { DiscordPresenceSettings } from './DiscordPresenceSettings'
import { UpdateSettings } from './UpdateSettings'
import { Group, IconButton, Row } from './ui'
import { UsageSettings } from '../usage/UsageSettings'
import {
  languageStore,
  useLanguagePreference,
  useT,
  type LanguagePreference,
  type MessageKey,
} from '../i18n'

const THEMES: { id: ThemePreference; label: MessageKey }[] = [
  { id: 'system', label: 'settings.theme.system' },
  { id: 'light', label: 'settings.theme.light' },
  { id: 'dark', label: 'settings.theme.dark' },
]

const MATERIALS: { id: WindowMaterial; label: MessageKey }[] = [
  { id: 'solid', label: 'settings.material.solid' },
  { id: 'transparent', label: 'settings.material.transparent' },
]

const LANGUAGES: { id: LanguagePreference; label: MessageKey }[] = [
  { id: 'system', label: 'settings.language.system' },
  { id: 'en', label: 'settings.language.en' },
  { id: 'ko', label: 'settings.language.ko' },
]

const ACCENT_NAMES: Record<(typeof ACCENTS)[number]['name'], MessageKey> = {
  Sky: 'settings.accent.sky',
  White: 'settings.accent.white',
  Red: 'settings.accent.red',
  Orange: 'settings.accent.orange',
  Yellow: 'settings.accent.yellow',
  Green: 'settings.accent.green',
  Blue: 'settings.accent.blue',
  Purple: 'settings.accent.purple',
  Pink: 'settings.accent.pink',
}

const SECTIONS: {
  id: SettingsSection
  label: MessageKey
  icon: IconName
}[] = [
  { id: 'general', label: 'settings.section.general', icon: 'settings' },
  { id: 'notifications', label: 'settings.section.notifications', icon: 'inbox' },
  { id: 'connection', label: 'settings.section.connection', icon: 'globe' },
  { id: 'account', label: 'settings.section.models', icon: 'bolt' },
  { id: 'memory', label: 'settings.section.memory', icon: 'file' },
  { id: 'notes', label: 'notes.settings.section', icon: 'folder' },
  { id: 'workspaces', label: 'settings.section.workspaces', icon: 'terminal' },
  { id: 'devices', label: 'settings.section.devices', icon: 'computer' },
  { id: 'import', label: 'settings.section.import', icon: 'download' },
  { id: 'connectors', label: 'settings.section.connectors', icon: 'share' },
  { id: 'setup', label: 'settings.section.setup', icon: 'shield' },
  { id: 'cleanup', label: 'settings.section.cleanup', icon: 'tool' },
  { id: 'usage', label: 'settings.section.usage', icon: 'usage' },
]

function isSection(value: string): value is SettingsSection {
  return value === 'computer' || SECTIONS.some((section) => section.id === value)
}

function withComputer(
  sections: { id: SettingsSection; label: MessageKey; icon: IconName }[],
  platform: string | undefined,
) {
  if (platform !== 'darwin') return sections
  const computer = {
    id: 'computer' as const,
    label: 'settings.section.computer' as const,
    icon: 'computer' as const,
  }
  const at = sections.findIndex((section) => section.id === 'devices')
  const next = sections.slice()
  next.splice(at < 0 ? next.length : at + 1, 0, computer)
  return next
}

function isTheme(value: string): value is ThemePreference {
  return THEMES.some((theme) => theme.id === value)
}

function isMaterial(value: string): value is WindowMaterial {
  return MATERIALS.some((material) => material.id === value)
}

function isLanguageChoice(value: string): value is LanguagePreference {
  return LANGUAGES.some((language) => language.id === value)
}

export function LanguagePicker() {
  const t = useT()
  const preference = useLanguagePreference()
  return (
    <RadioGroup.Root
      className="segmented"
      aria-label={t('settings.language')}
      orientation="horizontal"
      value={preference}
      onValueChange={(value) => {
        if (isLanguageChoice(value)) languageStore.set(value)
      }}
    >
      {LANGUAGES.map((language) => (
        <RadioGroup.Item
          key={language.id}
          value={language.id}
          className="segment"
          lang={language.id === 'system' ? undefined : language.id}
        >
          {t(language.label)}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}

function AccentPicker() {
  const t = useT()
  const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get)
  const [draft, setDraft] = useState(appearance.accent)
  const current = appearance.accent.toLowerCase()
  return (
    <div className="accent-picker">
      <RadioGroup.Root
        className="swatches"
        aria-label={t('settings.accentColor')}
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
            aria-label={t(ACCENT_NAMES[accent.name])}
            style={{ background: accent.value }}
          />
        ))}
      </RadioGroup.Root>
      <input
        className="hex-input"
        aria-label={t('settings.customAccent')}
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
  const t = useT()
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

  const betaBuild = appVersion !== null && isBetaBuild(appVersion)
  const versionDescription = betaBuild
    ? t('settings.version.beta')
    : t('settings.version.installed')
  const versionLabel = appVersion
    ? betaBuild
      ? t('settings.version.betaLabel', { version: appVersion })
      : appVersion
    : t('settings.browserPreview')

  return (
    <Group title={t('settings.about')}>
      <Row label={t('settings.version')} description={versionDescription}>
        <span className="settings-value">{versionLabel}</span>
      </Row>
      <Row label={t('settings.copyright')} description={t('settings.copyrightDescription')}>
        <span className="settings-value">Geunyoung Chae (chaeyn)</span>
      </Row>
      <Row label={t('settings.runtime')} description={t('settings.runtimeDescription')}>
        <span className="settings-value">
          {versions
            ? `Electron ${versions.electron} · Chrome ${versions.chrome}`
            : t('settings.browserPreview')}
        </span>
      </Row>
    </Group>
  )
}

function General({ versions }: { versions: MaruBridge['versions'] | null }) {
  const t = useT()
  const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get)
  return (
    <>
      <Group title={t('settings.appearance')}>
        <Row label={t('settings.language')} description={t('settings.languageDescription')}>
          <LanguagePicker />
        </Row>
        <Row label={t('settings.theme')} description={t('settings.themeDescription')}>
          <RadioGroup.Root
            className="segmented"
            aria-label={t('settings.theme')}
            orientation="horizontal"
            value={appearance.theme}
            onValueChange={(theme) => {
              if (isTheme(theme)) appearanceStore.set({ ...appearance, theme })
            }}
          >
            {THEMES.map((theme) => (
              <RadioGroup.Item key={theme.id} value={theme.id} className="segment">
                {t(theme.label)}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </Row>
        <Row label={t('settings.transparency')} description={t('settings.transparencyDescription')}>
          <RadioGroup.Root
            className="segmented"
            aria-label={t('settings.transparency')}
            orientation="horizontal"
            value={appearance.material}
            onValueChange={(material) => {
              if (isMaterial(material)) appearanceStore.set({ ...appearance, material })
            }}
          >
            {MATERIALS.map((material) => (
              <RadioGroup.Item key={material.id} value={material.id} className="segment">
                {t(material.label)}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </Row>
        <Row label={t('settings.accent')} description={t('settings.accentDescription')}>
          <AccentPicker />
        </Row>
      </Group>
      <ServerDefaults />
      <DiscordPresenceSettings />
      <UpdateSettings />
      <AboutBuildLabel versions={versions} />
    </>
  )
}

function Usage() {
  return <UsageSettings />
}

type Props = {
  section: SettingsSection
  memoryAgentId?: string | undefined
  versions: MaruBridge['versions'] | null
  connection: ConnectionApi | null
  onSectionChange(section: SettingsSection): void
  onClose(): void
}

export function SettingsModal({
  section,
  memoryAgentId,
  versions,
  connection,
  onSectionChange,
  onClose,
}: Props) {
  const t = useT()
  const container = usePortalContainer()
  const tabsRef = useRef<HTMLDivElement>(null)
  const devices = useServerDevices()
  const serverPaired = devices.state !== 'off'
  const connectorsApi = useServerConnectorsApi()
  const connectorsShown = useServerConnectors(connectorsApi).state !== 'off'
  const agents = useAssistantState().index.agents
  const sections = withComputer(
    SECTIONS.filter(
      (candidate) =>
        ((candidate.id !== 'devices' && candidate.id !== 'import') || serverPaired) &&
        (candidate.id !== 'connectors' || connectorsShown),
    ),
    window.maru?.platform,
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
                <Dialog.Title className="modal-nav-title">{t('settings.title')}</Dialog.Title>
                <Tabs.List
                  ref={tabsRef}
                  className="modal-nav-list"
                  aria-label={t('settings.sections')}
                >
                  {sections.map((candidate) => (
                    <Tabs.Trigger
                      key={candidate.id}
                      value={candidate.id}
                      className="modal-nav-item"
                    >
                      <Icon name={candidate.icon} />
                      {t(candidate.label)}
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
              </div>
              {sections.map((candidate) => (
                <Tabs.Content key={candidate.id} value={candidate.id} className="modal-body">
                  <header className="modal-header">
                    <h3 className="modal-title">{t(candidate.label)}</h3>
                    <Dialog.Close asChild>
                      <IconButton label={t('settings.closeSettings')} icon="close" iconSize={16} />
                    </Dialog.Close>
                  </header>
                  {candidate.id === 'general' && <General versions={versions} />}
                  {candidate.id === 'notifications' && <NotificationsSettings />}
                  {candidate.id === 'connection' && <ConnectionSettings api={connection} />}
                  {candidate.id === 'account' && (
                    <AccountSettings onOpenConnection={() => onSectionChange('connection')} />
                  )}
                  {candidate.id === 'memory' && <MemorySettings initialAgentId={memoryAgentId} />}
                  {candidate.id === 'notes' && <NotesSettings />}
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
                  {candidate.id === 'computer' && <MacComputerSettings />}
                  {candidate.id === 'cleanup' && (
                    <>
                      <MediaSizeSettings />
                      <CleanupSettings />
                    </>
                  )}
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
