// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  document.getSelection()?.removeAllRanges()
})

function press(
  target: EventTarget,
  mod: 'meta' | 'ctrl',
  extra: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'a',
    code: 'KeyA',
    bubbles: true,
    cancelable: true,
    metaKey: mod === 'meta',
    ctrlKey: mod === 'ctrl',
    ...extra,
  })
  target.dispatchEvent(event)
  return event
}

function selectedText(): string {
  return document.getSelection()?.toString() ?? ''
}

describe('select-all inside a code block', () => {
  const source = 'Before the block.\n\n```text\nalpha-line\n```\n\nAfter the block.'

  it('selects only that block on Cmd+A and Ctrl+A when the block is focused', () => {
    const { container } = render(createElement(Markdown, { text: source }))
    const pre = container.querySelector('pre')
    if (!(pre instanceof HTMLPreElement)) throw new Error('missing code block')
    expect(pre.tabIndex).toBe(0)
    pre.focus()
    const cmd = press(pre, 'meta')
    expect(cmd.defaultPrevented).toBe(true)
    expect(selectedText()).toContain('alpha-line')
    expect(selectedText()).not.toContain('Before')
    expect(selectedText()).not.toContain('After')

    document.getSelection()?.removeAllRanges()
    const ctrl = press(pre, 'ctrl')
    expect(ctrl.defaultPrevented).toBe(true)
    expect(selectedText()).toContain('alpha-line')
    expect(selectedText()).not.toContain('After')
  })

  it('selects only the block that holds the selection', () => {
    const { container } = render(
      createElement(Markdown, { text: '```text\none\n```\n\n```text\ntwo\n```' }),
    )
    const blocks = [...container.querySelectorAll('pre')]
    const second = blocks[1]
    const code = second?.querySelector('code')
    if (!second || !code) throw new Error('missing second code block')
    const button = document.createElement('button')
    document.body.append(button)
    button.focus()
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    expect(selection?.isCollapsed).toBe(false)
    const event = press(button, 'meta')
    expect(event.defaultPrevented).toBe(true)
    expect(selectedText()).toContain('two')
    expect(selectedText()).not.toContain('one')
  })

  it('leaves Cmd+A alone outside a code block, in a text field, and for other chords', () => {
    const { container } = render(createElement(Markdown, { text: source }))
    const pre = container.querySelector('pre')
    if (!(pre instanceof HTMLPreElement)) throw new Error('missing code block')
    const outside = press(document.body, 'meta')
    expect(outside.defaultPrevented).toBe(false)

    const shifted = press(pre, 'meta', { shiftKey: true })
    expect(shifted.defaultPrevented).toBe(false)

    const field = document.createElement('textarea')
    document.body.append(field)
    field.focus()
    const typed = press(field, 'ctrl')
    expect(typed.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(field)
  })

  it('stops handling select-all after the last markdown view unmounts', () => {
    const view = render(createElement(Markdown, { text: source }))
    const markdown = view.container.querySelector('.markdown')
    if (!(markdown instanceof HTMLElement)) throw new Error('missing markdown')
    const copy = markdown.cloneNode(true)
    view.unmount()
    document.body.append(copy)
    const pre = copy instanceof HTMLElement ? copy.querySelector('pre') : null
    if (!(pre instanceof HTMLPreElement)) throw new Error('missing code block')
    pre.focus()
    const event = press(pre, 'meta')
    expect(event.defaultPrevented).toBe(false)
  })
})
