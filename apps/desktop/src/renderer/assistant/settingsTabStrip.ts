export type StripBox = {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * How far to scroll a strip so `item` sits fully inside it. `pad` is extra
 * room added only when the item is actually clipped. Zero when it is already
 * inside, even if it sits closer than `pad` to an edge.
 */
export function scrollDeltaToReveal(
  strip: StripBox,
  item: StripBox,
  pad = 8,
): { x: number; y: number } {
  let x = 0
  let y = 0
  if (item.left < strip.left) x = item.left - strip.left - pad
  else if (item.right > strip.right) x = item.right - strip.right + pad
  if (item.top < strip.top) y = item.top - strip.top - pad
  else if (item.bottom > strip.bottom) y = item.bottom - strip.bottom + pad
  return { x, y }
}

/** Keep the selected settings tab inside the strip after a section change or a resize. */
export function revealSelectedTab(strip: HTMLElement): void {
  const selected = strip.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!selected) return
  const delta = scrollDeltaToReveal(strip.getBoundingClientRect(), selected.getBoundingClientRect())
  if (delta.x !== 0) strip.scrollLeft += delta.x
  if (delta.y !== 0) strip.scrollTop += delta.y
}
