// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { captureAnchor, chunkWaitMs, heldScrollTop, SCROLL_SETTLE_MS } from './scrollAnchor'

describe('heldScrollTop', () => {
  it('keeps the visible row when scrollTop moves while rows are inserted above it', () => {
    const next = heldScrollTop({
      grew: 160,
      measuredTop: 290,
      scrollTop: 327,
      measuredOffset: 320,
      anchorOffsetTop: 480,
      allowGrowthFallback: true,
    })
    expect(next).toBe(450)
    expect(480 - (next ?? 0)).toBe(320 - 290)
  })

  it('does not add the growth again when the browser already moved with the row', () => {
    expect(
      heldScrollTop({
        grew: 160,
        measuredTop: 290,
        scrollTop: 450,
        measuredOffset: 320,
        anchorOffsetTop: 480,
        allowGrowthFallback: true,
      }),
    ).toBeNull()
  })

  it('leaves a user scroll alone when the anchored row did not move', () => {
    expect(
      heldScrollTop({
        grew: 0,
        measuredTop: 200,
        scrollTop: 80,
        measuredOffset: 400,
        anchorOffsetTop: 400,
        allowGrowthFallback: true,
      }),
    ).toBeNull()
  })

  it('holds the row when a row above it shrinks', () => {
    expect(
      heldScrollTop({
        grew: -80,
        measuredTop: 200,
        scrollTop: 200,
        measuredOffset: 500,
        anchorOffsetTop: 420,
        allowGrowthFallback: false,
      }),
    ).toBe(120)
  })

  it('adds the growth to the current scrollTop when no row can be held', () => {
    expect(
      heldScrollTop({
        grew: 480,
        measuredTop: 10,
        scrollTop: 47,
        measuredOffset: null,
        anchorOffsetTop: null,
        allowGrowthFallback: true,
      }),
    ).toBe(527)
  })

  it('does not add growth that the browser already applied, and ignores a shrink without a row', () => {
    expect(
      heldScrollTop({
        grew: 480,
        measuredTop: 10,
        scrollTop: 490,
        measuredOffset: null,
        anchorOffsetTop: null,
        allowGrowthFallback: true,
      }),
    ).toBeNull()
    expect(
      heldScrollTop({
        grew: 480,
        measuredTop: 10,
        scrollTop: 10,
        measuredOffset: null,
        anchorOffsetTop: null,
        allowGrowthFallback: false,
      }),
    ).toBeNull()
  })
})

describe('chunkWaitMs', () => {
  it('waits out an in-flight scroll and mounts while following', () => {
    expect(chunkWaitMs(0, false)).toBe(SCROLL_SETTLE_MS)
    expect(chunkWaitMs(SCROLL_SETTLE_MS - 1, false)).toBe(1)
    expect(chunkWaitMs(SCROLL_SETTLE_MS, false)).toBe(0)
    expect(chunkWaitMs(0, true)).toBe(0)
  })
})

describe('captureAnchor', () => {
  afterEach(() => {
    document.body.replaceChildren()
    Reflect.deleteProperty(document, 'elementsFromPoint')
  })

  it('measures the row under the pointer and not the rows above it', () => {
    const scroller = document.createElement('div')
    const thread = document.createElement('div')
    thread.className = 'thread'
    scroller.append(thread)
    const reads: string[] = []
    for (const id of ['above', 'under', 'below']) {
      const row = document.createElement('div')
      row.className = 'message'
      row.dataset.messageId = id
      const offset = id === 'above' ? 0 : id === 'under' ? 400 : 800
      Object.defineProperty(row, 'offsetTop', { configurable: true, get: () => offset })
      Object.defineProperty(row, 'offsetHeight', {
        configurable: true,
        get() {
          reads.push(id)
          return 200
        },
      })
      thread.append(row)
    }
    document.body.append(scroller)
    scroller.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        width: 400,
        height: 600,
        right: 400,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    const under = thread.children[1] as HTMLElement
    under.getBoundingClientRect = () =>
      ({
        top: 100,
        left: 0,
        width: 400,
        height: 200,
        right: 400,
        bottom: 300,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect
    document.elementsFromPoint = () => [under]
    scroller.scrollTop = 380

    const anchor = captureAnchor(scroller, 200)

    expect(anchor).toMatchObject({ key: 'under', offsetTop: 400, viewportOffset: 20 })
    expect(reads).not.toContain('above')
    expect(reads).not.toContain('below')
  })
})
