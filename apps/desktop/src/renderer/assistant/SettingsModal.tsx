import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Tabs from '@radix-ui/react-tabs'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import type { MaruBridge } from '../../shared/bridge'
import { RunsSettings } from '../runs'
import { Icon } from './icons'
import { ACCENTS, appearanceStore, isHexColor, type ThemePreference } from './settings'
import type { SettingsSection } from './Sidebar'
import { usePortalContainer } from './context'
import { IconButton } from './ui'

const THEMES: { id: ThemePreference; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const SECTIONS: { id: SettingsSection; label: string; icon: 'settings' | 'terminal' | 'usage' }[] =
  [
    { id: 'general', label: 'General', icon: 'settings' },
    { id: 'runs', label: 'Runs', icon: 'terminal' },
    { id: 'usage', label: 'Usage', icon: 'usage' },
  ]

function isSection(value: string): value is SettingsSection {
  return SECTIONS.some((section) => section.id === value)
}

function isTheme(value: string): value is ThemePreference {
  return THEMES.some((theme) => theme.id === value)
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{title}</h4>
      <div className="settings-card">{children}</div>
    </section>
  )
}

function Row({
  label,
  description,
  children,
}: {
  label: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        <span className="settings-row-description">{description}</span>
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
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
        <Row label="Accent" description="Used for focus rings, selection, and the send button.">
          <AccentPicker />
        </Row>
      </Group>
      <Group title="About">
        <Row label="Runtime" description="Versions bundled with this desktop build.">
          <span className="settings-value">
            {versions
              ? `Electron ${versions.electron} · Chrome ${versions.chrome}`
              : 'Browser preview'}
          </span>
        </Row>
      </Group>
    </>
  )
}

function Usage() {
  return (
    <Group title="This month">
      <Row label="Tokens" description="Per-agent token use, once the Gateway reports it.">
        <span className="settings-value">Not available yet</span>
      </Row>
      <Row label="Background runs" description="Routine and delegated runs across agents.">
        <span className="settings-value">Not available yet</span>
      </Row>
    </Group>
  )
}

type Props = {
  section: SettingsSection
  versions: MaruBridge['versions'] | null
  onSectionChange(section: SettingsSection): void
  onClose(): void
}

export function SettingsModal({ section, versions, onSectionChange, onClose }: Props) {
  const container = usePortalContainer()
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal" aria-describedby={undefined}>
            <Tabs.Root
              className="modal-tabs"
              orientation="vertical"
              value={section}
              onValueChange={(value) => isSection(value) && onSectionChange(value)}
            >
              <div className="modal-nav">
                <Dialog.Title className="modal-nav-title">Settings</Dialog.Title>
                <Tabs.List className="modal-nav-list" aria-label="Settings sections">
                  {SECTIONS.map((candidate) => (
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
              {SECTIONS.map((candidate) => (
                <Tabs.Content key={candidate.id} value={candidate.id} className="modal-body">
                  <header className="modal-header">
                    <h3 className="modal-title">{candidate.label}</h3>
                    <Dialog.Close asChild>
                      <IconButton label="Close settings" icon="close" iconSize={16} />
                    </Dialog.Close>
                  </header>
                  {candidate.id === 'general' && <General versions={versions} />}
                  {candidate.id === 'runs' && <RunsSettings />}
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
