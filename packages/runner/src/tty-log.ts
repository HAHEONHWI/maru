import { open } from 'node:fs/promises'

export const LOG_VIEW_MAX_BYTES = 128 * 1024
const LAST_LINE_SCAN_BYTES = 8 * 1024
const LAST_LINE_MAX_CHARS = 200

const esc = String.fromCharCode(0x1b)
const bel = String.fromCharCode(0x07)
const ANSI = new RegExp(
  `${esc}\\[[0-?]*[ -/]*[@-~]|${esc}\\][^${bel}${esc}]*(?:${bel}|${esc}\\\\)|${esc}[()*+][0-9A-Za-z]|${esc}[@-Z\\\\-_]`,
  'g',
)
const CONTROL = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  'g',
)

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '').replace(CONTROL, '')
}





export async function readTail(path: string, maxBytes: number): Promise<string | null> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return null
  }
  try {
    const { size } = await handle.stat()
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    const text = buffer.subarray(0, bytesRead).toString('utf8')
    if (start === 0) return text
    const newline = text.indexOf('\n')
    return newline === -1 ? '' : text.slice(newline + 1)
  } finally {
    await handle.close()
  }
}

export function lastLine(text: string): string | null {
  const lines = stripAnsi(text).split(/\r\n|\r|\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim()
    if (line) return line.slice(0, LAST_LINE_MAX_CHARS)
  }
  return null
}





const SCREEN_CHROME: readonly RegExp[] = [
  /^[\s\u2500-\u257f]*$/, 
  /^[\s│|]*[❯>›→]/, 
  /esc to interrupt|shift\+tab|\? for shortcuts|ctrl\+[a-z] to/i,
  /^\s*⎿\s+Tip:/,
  /^\s*~?\/\S* · /, 
  /^\s*\S+ · \d+(?:\.\d+)?% · /, 
]

export function screenLastLine(screen: string): string | null {
  const lines = stripAnsi(screen).split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (!SCREEN_CHROME.some((pattern) => pattern.test(line))) {
      return line.trim().slice(0, LAST_LINE_MAX_CHARS)
    }
  }
  return null
}

export async function readLastLine(path: string): Promise<string | null> {
  const tail = await readTail(path, LAST_LINE_SCAN_BYTES)
  return tail === null ? null : lastLine(tail)
}
