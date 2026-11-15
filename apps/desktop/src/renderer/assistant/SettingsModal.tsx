import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { MaruBridge } from '../../shared/bridge'
import { Icon } from './icons'
import { ACCENTS, appearanceStore, isHexColor, type ThemePreference } from './settings'
import type { SettingsSection } from './Sidebar'

const THEMES: { id: ThemePreference; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const SECTIONS: { id: SettingsSection; label: string; icon: 'settings' | 'usage' }[] = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'usage', label: 'Usage', icon: 'usage' },
]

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
  const setAccent = (accent: string) => {
    setDraft(accent)
    appearanceStore.set({ ...appearance, accent })
  }
  return (
    <div className="accent-picker">
      <div className="swatches" role="radiogroup" aria-label="Accent color">
        {ACCENTS.map((accent) => (
          <button
            key={accent.value}
            type="button"
            role="radio"
            className="swatch"
            aria-checked={appearance.accent.toLowerCase() === accent.value}
            aria-label={accent.name}
            title={accent.name}
            style={{ background: accent.value }}
            onClick={() => setAccent(accent.value)}
          />
        ))}
      </div>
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
          <div className="segmented" role="radiogroup" aria-label="Theme">
            {THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                role="radio"
                className="segment"
                aria-checked={appearance.theme === theme.id}
                onClick={() => appearanceStore.set({ ...appearance, theme: theme.id })}
              >
                {theme.label}
              </button>
            ))}
          </div>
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
  const title = SECTIONS.find((candidate) => candidate.id === section)?.label
  const dialog = useRef<HTMLDivElement>(null)
  useEffect(() => dialog.current?.focus(), [])
  return (
    <div
      className="scrim"
      data-align="center"
      onPointerDown={(event) => event.target === event.currentTarget && onClose()}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        ref={dialog}
      >
        <nav className="modal-nav" aria-label="Settings sections">
          <h2 className="modal-nav-title" id="settings-title">
            Settings
          </h2>
          {SECTIONS.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className="modal-nav-item"
              aria-current={candidate.id === section ? 'page' : undefined}
              onClick={() => onSectionChange(candidate.id)}
            >
              <Icon name={candidate.icon} />
              {candidate.label}
            </button>
          ))}
        </nav>
        <div className="modal-body">
          <header className="modal-header">
            <h3 className="modal-title">{title}</h3>
            <button
              type="button"
              className="icon-button"
              aria-label="Close settings"
              title="Close"
              onClick={onClose}
            >
              <Icon name="close" size={16} />
            </button>
          </header>
          {section === 'general' ? <General versions={versions} /> : <Usage />}
        </div>
      </div>
    </div>
  )
}
