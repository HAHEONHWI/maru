export type StripBox = {
  left: number
  top: number
  right: number
  bottom: number
}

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

export function revealSelectedTab(strip: HTMLElement): void {
  const selected = strip.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!selected) return
  const delta = scrollDeltaToReveal(strip.getBoundingClientRect(), selected.getBoundingClientRect())
  if (delta.x !== 0) strip.scrollLeft += delta.x
  if (delta.y !== 0) strip.scrollTop += delta.y
}
