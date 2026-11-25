/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdaterApi, UpdaterSnapshot } from '../../shared/updater'
import { VersionMismatchNotice } from './VersionMismatchNotice'

afterEach(cleanup)

function snapshot(server: string | null, forced = false): UpdaterSnapshot {
  return {
    status: { kind: 'not-available' },
    settings: { autoCheck: true, channel: 'stable' },
    currentVersion: '0.3.0',
    allowed: true,
    gate: forced ? { kind: 'forced', latest: '0.4.0', text: 'Update.' } : { kind: 'hidden' },
    server,
  }
}

function api(value: UpdaterSnapshot, overrides: Partial<UpdaterApi> = {}): UpdaterApi {
  return {
    get: async () => value,
    settings: async () => value.settings,
    saveSettings: async (settings) => settings,
    check: async () => value,
    restartToUpdate: async () => ({ ok: true }),
    updateServer: async () => ({ ok: true }),
    onChange: () => () => undefined,
    ...overrides,
  }
}

describe('VersionMismatchNotice', () => {
  it('offers to update a server that is behind', async () => {
    const updateServer = vi.fn(async () => ({ ok: true as const }))
    render(<VersionMismatchNotice api={api(snapshot('0.2.0'), { updateServer })} />)
    expect(await screen.findByText('Maru Server is 0.2.0. This app is 0.3.0.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update Maru Server' }))
    await waitFor(() => expect(updateServer).toHaveBeenCalledOnce())
  })

  it('shows why the server did not update', async () => {
    const updateServer = async () => ({
      ok: false as const,
      message: 'Maru Server did not update.',
    })
    render(<VersionMismatchNotice api={api(snapshot('0.2.0'), { updateServer })} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Update Maru Server' }))
    expect(await screen.findByText('Maru Server did not update.')).toBeTruthy()
  })

  it('offers to update the app when the server is ahead', async () => {
    const check = vi.fn(async () => snapshot('0.4.0'))
    render(<VersionMismatchNotice api={api(snapshot('0.4.0'), { check })} />)
    expect(await screen.findByText('This app is 0.3.0. Maru Server is 0.4.0.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update Maru' }))
    await waitFor(() => expect(check).toHaveBeenCalledOnce())
  })

  it('stays hidden when versions match, no server answers, or an update is forced', async () => {
    for (const value of [snapshot('0.3.0'), snapshot(null), snapshot('0.2.0', true)]) {
      const { container } = render(<VersionMismatchNotice api={api(value)} />)
      await waitFor(() => expect(container.textContent).toBe(''))
      cleanup()
    }
  })

  it('hides after Dismiss', async () => {
    render(<VersionMismatchNotice api={api(snapshot('0.2.0'))} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
