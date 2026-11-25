/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ForcedUpdateScreen, OptionalUpdateDialog, ReleaseUpdate } from './ReleaseUpdate'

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

  it('does not block when there is no updater', () => {
    render(<ReleaseUpdate />)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
