import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Tmux } from './tmux'
import { windowKey } from './tmux-target'

/** Writes a synthetic run directory. `undefined` values are skipped. */
export async function writeRun(
  root: string,
  id: string,
  files: Record<string, string | undefined>,
): Promise<string> {
  const dir = join(root, id)
  await mkdir(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    if (content !== undefined) await writeFile(join(dir, name), content)
  }
  return dir
}

function keyOf(target: string | undefined): string {
  const match = /^=([^:]+):=(.+)$/.exec(target ?? '')
  return match ? windowKey(match[1] ?? '', match[2] ?? '') : ''
}

/** A tmux stand-in that records argv and models which windows exist. */
export function createFakeTmux(windows: string[] = []) {
  const state = {
    windows: new Set(windows.map((w) => w.replace(':', '\t'))),
    sessions: [] as string[],
    alternateScreen: false,
    calls: [] as string[][],
  }
  const tmux: Tmux = async (args) => {
    state.calls.push([...args])
    const ok = (stdout = '') => ({ ok: true as const, stdout })
    switch (args[0]) {
      case 'list-windows':
        return ok([...state.windows].map((w) => `${w}\n`).join(''))
      case 'link-window':
        return state.windows.has(keyOf(args[args.indexOf('-s') + 1])) ? ok() : { ok: false }
      case 'kill-window':
        state.windows.delete(keyOf(args[2]))
        return ok()
      case 'list-clients':
        return ok('/dev/pts/9\n')
      case 'list-sessions':
        return ok(state.sessions.map((s) => `${s}\n`).join(''))
      case 'display-message':
        return ok(state.alternateScreen ? '1\n' : '0\n')
      default:
        return ok()
    }
  }
  const callsTo = (command: string) => state.calls.filter((call) => call[0] === command)
  return { tmux, state, callsTo }
}
