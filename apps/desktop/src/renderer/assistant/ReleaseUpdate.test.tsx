/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdaterSnapshot } from '../../shared/updater'
import {
  ForcedUpdateScreen,
  OptionalUpdateDialog,
  ReleaseUpdate,
  SidebarReleaseButton,
  UpdateAffordance,
} from './ReleaseUpdate'

function snapshot(gate: UpdaterSnapshot['gate']): UpdaterSnapshot {
  return {
    status: { kind: 'not-available' },
    settings: { autoCheck: true, channel: 'stable' },
    currentVersion: '0.1.0',
    allowed: true,
    gate,
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('release update screen', () => {
  it('shows one Update button on the forced screen', () => {
    const onUpdate = vi.fn()
    render(
      <ForcedUpdateScreen
        text="Please update."
        problem={null}
        busy={false}
        label="Update"
        onUpdate={onUpdate}
      />,
    )
    expect(screen.getByRole('alertdialog').textContent).toContain('Please update.')
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    expect(onUpdate).toHaveBeenCalledOnce()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('shows the feed text with Restart to update and Later', () => {
    const onLater = vi.fn()
    const onRestart = vi.fn()
    render(
      <OptionalUpdateDialog
        text="Optional text."
        open
        busy={false}
        warning={false}
        problem={null}
        onLater={onLater}
        onRestart={onRestart}
      />,
    )
    expect(screen.getByRole('alertdialog').textContent).toContain('Optional text.')
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    expect(onLater).toHaveBeenCalledOnce()
    expect(onRestart).toHaveBeenCalledOnce()
  })

  it('draws the round update button', () => {
    const onOpen = vi.fn()
    render(<UpdateAffordance onOpen={onOpen} />)
    const button = screen.getByRole('button', { name: 'Update' })
    expect(button.className).toContain('sidebar-update')
    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('shows the round button for an optional update and nothing when the feed is quiet', async () => {
    Object.assign(window, {
      maru: {
        updater: {
          get: async () => snapshot({ kind: 'optional', latest: '0.1.1', text: 'Ready.' }),
          onChange: () => () => undefined,
        },
      },
    })
    const optional = render(<SidebarReleaseButton />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy())
    optional.unmount()

    Object.assign(window, {
      maru: {
        updater: {
          get: async () => snapshot({ kind: 'hidden' }),
          onChange: () => () => undefined,
        },
      },
    })
    render(<SidebarReleaseButton />)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Update' })).toBeNull())
  })

  it('does not block when there is no updater', () => {
    render(<ReleaseUpdate />)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
