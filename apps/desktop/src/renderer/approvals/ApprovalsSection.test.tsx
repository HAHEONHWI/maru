// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalsSnapshot } from '../../shared/approvals'
import { ApprovalsSection } from './ApprovalsSection'

const offline: ApprovalsSnapshot = {
  link: { state: 'offline', problem: { code: 'unreachable', detail: 'connect ECONNREFUSED' } },
  pending: [],
}

beforeEach(() => {
  vi.stubGlobal('maru', {
    approvals: {
      onChange: () => () => undefined,
      snapshot: () => Promise.resolve(offline),
    },
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ApprovalsSection', () => {
  it('shows the Gateway status for a Gateway bot', async () => {
    render(<ApprovalsSection />)
    expect((await screen.findByRole('status')).textContent).toContain('Gateway offline.')
  })

  it('leaves the Gateway status out for a Maru Server bot', async () => {
    render(<ApprovalsSection gateway={false} />)
    await act(() => Promise.resolve())
    expect(screen.getByText('Nothing is waiting for your approval.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
