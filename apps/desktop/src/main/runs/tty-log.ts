import { open } from 'node:fs/promises'

/** Ended runs stream this much of tty.log from disk into the terminal. */
export const LOG_VIEW_MAX_BYTES = 128 * 1024
const LAST_LINE_SCAN_BYTES = 8 * 1024
const LAST_LINE_MAX_CHARS = 200

const ANSI =
  // CSI, OSC (BEL or ST terminated), and the remaining two-byte escapes
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_]/g
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '').replace(CONTROL, '')
}

/**
 * A read that starts mid-file skips to the first newline, so it never begins
 * inside a UTF-8 sequence or an escape.
 */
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

/**
 * Agent TUIs end their screen with chrome: an input box, rules, key hints,
 * and a status footer. The last line of real output sits above it.
 */
const SCREEN_CHROME: readonly RegExp[] = [
  /^[\s\u2500-\u257f]*$/, // rules and box edges
  /^[\s│|]*[❯>›→]/, // the prompt, empty or with a placeholder
  /esc to interrupt|shift\+tab|\? for shortcuts|ctrl\+[a-z] to/i,
  /^\s*⎿\s+Tip:/,
  /^\s*~?\/\S* · /, // cwd · branch footer
  /^\s*\S+ · \d+(?:\.\d+)?% · /, // model · context footer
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
