// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type DiscordPresenceApi,
  type DiscordPresenceSettings,
  type DiscordPresenceSnapshot,
} from '../../shared/discord-presence'
import { DiscordPresenceSettings as DiscordSettings } from './DiscordPresenceSettings'
import { UiProvider } from './ui'

function install(initial: DiscordPresenceSnapshot) {
  let saved = initial
  const save = vi.fn(async (next: DiscordPresenceSettings): Promise<DiscordPresenceSnapshot> => {
    saved = { ...saved, ...next }
    return saved
  })
  const api: DiscordPresenceApi = {
    get: async () => saved,
    save,
    onChange: () => () => undefined,
  }
  Object.assign(window, { maru: { discord: api } })
  return { save }
}

afterEach(() => {
  cleanup()
  delete (window as { maru?: unknown }).maru
})

async function shown() {
  render(
    <UiProvider container={document.body}>
      <DiscordSettings />
    </UiProvider>,
  )
  await act(async () => {
    await Promise.resolve()
  })
}

describe('Show Maru on Discord', () => {
  it('hides the switch when the application id is empty', async () => {
    install({ available: false, enabled: false })
    await shown()
    expect(screen.queryByRole('switch', { name: 'Show Maru on Discord' })).toBeNull()
  })

  it('is off by default and turns the activity on', async () => {
    const { save } = install({ available: true, enabled: false })
    await shown()
    const toggle = screen.getByRole('switch', { name: 'Show Maru on Discord' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(save).toHaveBeenCalledWith({ enabled: true })
  })
})
