import type { SettingsSection } from './Sidebar'

type Listener = (section: SettingsSection) => void

let listener: Listener | null = null

export function bindSettingsNav(next: Listener): () => void {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

export function requestOpenSettings(section: SettingsSection): void {
  listener?.(section)
}
