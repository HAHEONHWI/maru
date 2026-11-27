// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCurrentLanguage } from '../../../shared/i18n'
import { findStatus } from './find'
import { FindBar } from './FindBar'

afterEach(() => {
  cleanup()
  setCurrentLanguage('en', ['en-US'])
})

describe('FindBar', () => {
  it('keeps typing in the find field and Enter / Shift+Enter move matches', () => {
    const onQueryChange = vi.fn()
    const onNext = vi.fn()
    const onPrevious = vi.fn()
    const onClose = vi.fn()
    render(
      <FindBar
        query="err"
        status="1 of 2"
        onQueryChange={onQueryChange}
        onNext={onNext}
        onPrevious={onPrevious}
        onClose={onClose}
      />,
    )
    const input = screen.getByRole('searchbox', { name: 'Find in terminal' }) as HTMLInputElement
    expect(input.value).toBe('err')
    expect(screen.getByText('1 of 2')).toBeTruthy()

    fireEvent.change(input, { target: { value: 'error' } })
    expect(onQueryChange).toHaveBeenCalledWith('error')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onNext).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onPrevious).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows Korean labels and match status when the language is Korean', () => {
    setCurrentLanguage('ko', ['ko-KR'])
    render(
      <FindBar
        query="err"
        status={findStatus(2, 0, 'err').label}
        onQueryChange={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('searchbox', { name: '터미널에서 찾기' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '다음 결과' })).toBeTruthy()
    expect(screen.getByText('1/2')).toBeTruthy()
  })
})
