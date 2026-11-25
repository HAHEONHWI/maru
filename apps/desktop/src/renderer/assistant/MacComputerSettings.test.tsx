// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MacComputerApi, MacComputerReady } from '../../shared/mac-computer'
import { MacComputerSettings } from './MacComputerSettings'

afterEach(() => {
  cleanup()
  delete (window as { maru?: unknown }).maru
})

function ready(patch: Partial<MacComputerReady> = {}): MacComputerReady {
  return {
    ok: true,
    connected: true,
    agentDesktop: { installed: true, version: '1.3.1', pinned: true },
    permissions: { accessibility: 'granted', screenRecording: 'denied' },
    aside: { installed: true, version: '1.2.3' },
    asideEnabled: false,
    install: 'npm install -g agent-desktop@1.3.1',
    ...patch,
  }
}

function install(api: MacComputerApi) {
  Object.assign(window, { maru: { platform: 'darwin', macComputer: api } })
}

describe('Mac computer use settings', () => {
  it('asks for a connection when the shell has no computer-use api', () => {
    render(<MacComputerSettings />)
    expect(screen.getByText("Connect to this Mac's Maru server.")).toBeTruthy()
  })

  it('leaves Aside off, and disables it when Aside is not installed', async () => {
    const status = vi.fn(async () =>
      ready({
        aside: { installed: false, version: null },
        agentDesktop: { installed: false, version: null, pinned: false },
      }),
    )
    install({ status, guide: vi.fn(), setAside: vi.fn() })
    render(<MacComputerSettings />)
    const box = await screen.findByRole('checkbox', {
      name: 'Use Aside for computer use (no history)',
    })
    expect((box as HTMLInputElement).checked).toBe(false)
    expect((box as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('Aside is not installed')).toBeTruthy()
    expect(screen.getByText('npm install -g agent-desktop@1.3.1')).toBeTruthy()
  })

  it('turns Aside on and opens the permission guide', async () => {
    const setAside = vi.fn(async () => ({ ok: true, asideEnabled: true }))
    const guide = vi.fn(async () => ({ ok: true, text: 'permissions guide started' }))
    install({ status: vi.fn(async () => ready()), guide, setAside })
    render(<MacComputerSettings />)
    const box = await screen.findByRole('checkbox', {
      name: 'Use Aside for computer use (no history)',
    })
    await act(async () => {
      fireEvent.click(box)
    })
    expect(setAside).toHaveBeenCalledWith(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open permission guide' }))
    })
    expect(guide).toHaveBeenCalled()
  })
})
