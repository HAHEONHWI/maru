// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalsSnapshot } from '../../shared/approvals'
import { ApprovalsSection } from './ApprovalsSection'

function stub(snapshot: ApprovalsSnapshot) {
  vi.stubGlobal('maru', {
    approvals: {
      onChange: () => () => undefined,
      snapshot: () => Promise.resolve(snapshot),
    },
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ApprovalsSection', () => {
  it('says when Maru Server is offline', async () => {
    stub({ state: 'offline', pending: [] })
    render(<ApprovalsSection />)
    expect((await screen.findByRole('status')).textContent).toContain('Maru Server is offline.')
  })

  it('shows no status while Maru Server is connected', async () => {
    stub({ state: 'connected', pending: [] })
    render(<ApprovalsSection />)
    await act(() => Promise.resolve())
    expect(screen.getByText('Nothing is waiting for your approval.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
