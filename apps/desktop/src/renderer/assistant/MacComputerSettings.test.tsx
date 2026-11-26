// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MacComputerApi, MacComputerReady } from '../../shared/mac-computer'
import { MacComputerSettings } from './MacComputerSettings'

const INSTALL =
  'CUA_DRIVER_RS_VERSION=0.62.1 /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"'

afterEach(() => {
  cleanup()
  delete (window as { maru?: unknown }).maru
})

function ready(patch: Partial<MacComputerReady> = {}): MacComputerReady {
  return {
    ok: true,
    connected: true,
    backend: 'cua-driver',
    cuaDriver: {
      installed: true,
      version: '0.62.1',
      pinned: true,
      reason:
        'Run cua-driver permissions grant, then allow CuaDriver in System Settings > Privacy & Security.',
    },
    permissions: { accessibility: 'granted', screenRecording: 'denied' },
    aside: { installed: true, version: '1.2.3', reason: null },
    install: INSTALL,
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
        aside: { installed: false, version: null, reason: 'Aside is not installed.' },
        cuaDriver: {
          installed: false,
          version: null,
          pinned: false,
          reason: `cua-driver 0.62.1 is required. Install it with ${INSTALL}.`,
        },
      }),
    )
    install({ status, guide: vi.fn(), setBackend: vi.fn() })
    render(<MacComputerSettings />)
    const aside = await screen.findByRole('radio', {
      name: 'Use Aside for computer use (no history)',
    })
    const cua = screen.getByRole('radio', { name: 'cua-driver' })
    expect((aside as HTMLInputElement).checked).toBe(false)
    expect((aside as HTMLInputElement).disabled).toBe(true)
    expect((cua as HTMLInputElement).checked).toBe(true)
    expect((cua as HTMLInputElement).disabled).toBe(false)
    expect(screen.getByText('Aside is not installed.')).toBeTruthy()
    // The control column says the state; the install command appears once, in the row's note.
    expect(screen.getByText('not installed')).toBeTruthy()
    expect(screen.queryByText(INSTALL)).toBeNull()
    const note = screen.getByText(`cua-driver 0.62.1 is required. Install it with ${INSTALL}.`)
    expect(note.classList.contains('settings-card-note')).toBe(true)
    expect(document.body.textContent?.split(INSTALL).length).toBe(2)
  })

  it('shows the installed version, not the install command, when cua-driver is pinned', async () => {
    install({ status: vi.fn(async () => ready()), guide: vi.fn(), setBackend: vi.fn() })
    render(<MacComputerSettings />)
    await screen.findByRole('radio', { name: 'cua-driver' })
    expect(screen.getByText('0.62.1')).toBeTruthy()
    expect(document.body.textContent).not.toContain(INSTALL)
  })

  it('chooses Aside, switches back, and opens the permission guide', async () => {
    const setBackend = vi.fn(async (backend: 'cua-driver' | 'aside') => ({ ok: true, backend }))
    const guide = vi.fn(async () => ({ ok: true, text: 'permissions guide started' }))
    install({ status: vi.fn(async () => ready()), guide, setBackend })
    render(<MacComputerSettings />)
    const aside = await screen.findByRole('radio', {
      name: 'Use Aside for computer use (no history)',
    })
    await act(async () => {
      fireEvent.click(aside)
    })
    expect(setBackend).toHaveBeenCalledWith('aside')
    const cua = screen.getByRole('radio', { name: 'cua-driver' })
    await act(async () => {
      fireEvent.click(cua)
    })
    expect(setBackend).toHaveBeenCalledWith('cua-driver')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open permission guide' }))
    })
    expect(guide).toHaveBeenCalled()
    expect(screen.getByText(/cua-driver permissions grant/)).toBeTruthy()
  })
})
