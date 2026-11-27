// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalsSnapshot } from '../../shared/approvals'
import { setCurrentLanguage } from '../../shared/i18n'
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
  setCurrentLanguage('en', ['en-US'])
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

  it('shows the empty state in Korean', async () => {
    setCurrentLanguage('ko', ['ko-KR'])
    stub({ state: 'connected', pending: [] })
    render(<ApprovalsSection />)
    await act(() => Promise.resolve())
    expect(screen.getByRole('heading').textContent).toBe('승인')
    expect(screen.getByText('승인을 기다리는 요청이 없어요.')).toBeTruthy()
  })
})
