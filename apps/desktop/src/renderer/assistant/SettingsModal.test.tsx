// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsModal } from './SettingsModal'
import { UiProvider } from './ui'

afterEach(cleanup)

function renderSettings() {
  render(
    <UiProvider container={null}>
      <SettingsModal
        section="general"
        versions={null}
        connection={null}
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
      />
    </UiProvider>,
  )
}

const root = document.documentElement
const savedAppearance = () => JSON.parse(window.localStorage.getItem('maru.appearance') ?? 'null')

describe('SettingsModal', () => {
  it('switches the theme on <html> and remembers the choice', () => {
    renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(root.dataset['theme']).toBe('light')
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(root.dataset['theme']).toBe('dark')
    expect(savedAppearance()).toMatchObject({ theme: 'dark' })
  })

  it('follows the OS color scheme when set to System', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? false : true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'System' }))
    expect(root.dataset['theme']).toBe('light')
    vi.unstubAllGlobals()
  })

  it('applies a swatch or a valid custom hex as the accent', () => {
    renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'Green' }))
    expect(root.style.getPropertyValue('--accent')).toBe('#3fbf7f')

    const hex = screen.getByRole('textbox', { name: 'Custom accent hex' })
    fireEvent.change(hex, { target: { value: '#12' } })
    expect(root.style.getPropertyValue('--accent')).toBe('#3fbf7f')

    fireEvent.change(hex, { target: { value: '#FF8800' } })
    expect(root.style.getPropertyValue('--accent')).toBe('#ff8800')
    expect(savedAppearance()).toMatchObject({ accent: '#ff8800' })
  })
})
