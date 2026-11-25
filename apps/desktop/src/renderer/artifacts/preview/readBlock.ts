import type { BlockContext } from '@lezer/markdown'

type Reader = {
  readonly input: { read(from: number, to: number): string }
  readonly to: number
}

/** Text from the current line to the end of the document. */
export function blockText(cx: BlockContext): string {
  const reader = cx as unknown as Reader
  return reader.input.read(cx.lineStart, reader.to)
}

/** Move the parser past a span that starts on the current line. `end` is an offset into that span. */
export function takeLines(cx: BlockContext, end: number): void {
  const target = cx.lineStart + end
  while (cx.lineStart < target) {
    if (!cx.nextLine()) return
  }
}
