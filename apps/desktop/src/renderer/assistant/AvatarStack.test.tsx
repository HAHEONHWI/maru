// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AvatarStack } from './AvatarStack'

const chief = { id: 'chief', name: 'Chief' }
const research = { id: 'research', name: 'Research' }
const writing = { id: 'writing', name: 'Writing' }
const crew = [chief, research, writing]

const items = (container: HTMLElement) => [...container.querySelectorAll('.avatar-stack-item')]

function slideOut(): () => void {
  const ends: (() => void)[] = []
  const finished = new Promise<void>((resolve) => ends.push(resolve))
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [{ finished }],
  })
  return () => {
    for (const end of ends) end()
  }
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
})

describe('AvatarStack', () => {
  it('stacks members in order with the leader on top and hides itself from assistive tech', () => {
    const { container } = render(<AvatarStack members={crew} size="xs" />)
    const stack = container.querySelector('.avatar-stack')
    expect(stack?.getAttribute('aria-hidden')).toBe('true')
    expect(stack?.getAttribute('data-size')).toBe('xs')
    const layers = items(container).map((item) => Number((item as HTMLElement).style.zIndex))
    expect(layers).toEqual([3, 2, 1])
    expect(container.querySelector('.avatar-stack-more')).toBeNull()
  })

  it('shows at most max avatars and counts the rest', () => {
    const { container } = render(<AvatarStack members={crew} size="sm" max={2} />)
    expect(items(container)).toHaveLength(2)
    expect(container.querySelector('.avatar-stack-more')?.textContent).toBe('+1')
  })

  it('keeps a departing member in place until its slide-out ends and slides in a new one', async () => {
    const end = slideOut()
    const { container, rerender } = render(<AvatarStack members={crew} size="xs" />)
    expect(items(container).some((item) => item.hasAttribute('data-entering'))).toBe(false)

    rerender(<AvatarStack members={[chief, writing]} size="xs" />)
    expect(items(container).map((item) => item.hasAttribute('data-departing'))).toEqual([
      false,
      true,
      false,
    ])

    await act(async () => {
      end()
      await Promise.resolve()
    })
    expect(items(container)).toHaveLength(2)
    expect(container.querySelector('[data-departing]')).toBeNull()

    rerender(<AvatarStack members={[chief, writing, { id: 'design', name: 'Design' }]} size="xs" />)
    expect(items(container).map((item) => item.hasAttribute('data-entering'))).toEqual([
      false,
      false,
      true,
    ])
  })

  it('drops a departing member at once when no slide-out runs, as under reduced motion', () => {
    const { container, rerender } = render(<AvatarStack members={crew} size="xs" />)
    rerender(<AvatarStack members={[research, writing]} size="xs" />)
    expect(items(container)).toHaveLength(2)
    expect(container.querySelector('[data-departing]')).toBeNull()
  })
})
