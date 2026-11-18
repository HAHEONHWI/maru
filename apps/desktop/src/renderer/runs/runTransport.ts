import { INPUT_MAX_BYTES, TERMINAL_SIZE, type SessionKey } from '../../shared/runs'
import type { TerminalTransport } from './terminal/transport'

/** UTF-16 units per input message: three UTF-8 bytes per unit at most. */
const INPUT_CHUNK_UNITS = Math.floor(INPUT_MAX_BYTES / 3)

/** Splits input under the bridge's size limit without breaking a surrogate pair. */
export function chunkInput(data: string, size = INPUT_CHUNK_UNITS): string[] {
  const chunks: string[] = []
  for (let start = 0; start < data.length;) {
    let end = Math.min(start + size, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--
    chunks.push(data.slice(start, end))
    start = end
  }
  return chunks
}

const cells = (n: number) => Math.min(TERMINAL_SIZE.max, Math.max(TERMINAL_SIZE.min, n))

export function sessionTransport(key: SessionKey): TerminalTransport {
  const { runs } = window.maru
  return {
    attach: (cols, rows) => runs.attach(key, cells(cols), cells(rows)),
    detach: () => runs.detach(key),
    input: (data) => {
      for (const chunk of chunkInput(data)) runs.input(key, chunk)
    },
    resize: (cols, rows) => runs.resize(key, cells(cols), cells(rows)),
    scroll: (lines) => runs.scroll(key, lines),
    onData: (callback) => runs.onData(key, callback),
    onStatus: (callback) => runs.onStatus(key, callback),
    copy: (text) => window.maru.clipboard.writeText(text),
    readClipboard: () => window.maru.clipboard.readText(),
  }
}
