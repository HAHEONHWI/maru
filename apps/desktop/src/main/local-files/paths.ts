import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, resolve } from 'node:path'
import { parseInboundMediaId, parseLocalFilePath } from '../../shared/local-files'

/** Where a Gateway on this machine stores `media://inbound/<id>` files. */
export function defaultInboundMediaDir(): string {
  const stateDir = process.env.OPENCLAW_STATE_DIR?.trim() || join(homedir(), '.openclaw')
  return join(stateDir, 'media', 'inbound')
}

function parseFileRef(raw: unknown, inboundDir: string): string | null {
  const mediaId = parseInboundMediaId(raw)
  return mediaId ? join(inboundDir, mediaId) : parseLocalFilePath(raw)
}

export type ResolvedLocalFile = {
  path: string
  size: number
}

/**
 * Resolves a renderer-supplied path to an existing regular file.
 * Symlinks are followed; the final path must stay absolute.
 */
export function resolveLocalFile(
  raw: unknown,
  inboundDir: string = defaultInboundMediaDir(),
): ResolvedLocalFile | string {
  const parsed = parseFileRef(raw, inboundDir)
  if (!parsed) return 'Path must be an absolute local file path.'

  const normalized = normalize(parsed)
  if (!isAbsolute(normalized)) return 'Path must be absolute.'

  let real: string
  try {
    real = realpathSync(normalized)
  } catch {
    return 'File not found.'
  }

  if (!isAbsolute(real)) return 'Path must be absolute.'

  let stats: ReturnType<typeof statSync>
  try {
    stats = statSync(real)
  } catch {
    return 'File not found.'
  }
  if (!stats.isFile()) return 'Path is not a file.'

  return { path: real, size: stats.size }
}

/**
 * Resolves a path for reveal-in-folder. The target may be missing; parent
 * reveal still helps when the user deleted the file after attaching it.
 */
export function resolveLocalPath(
  raw: unknown,
  inboundDir: string = defaultInboundMediaDir(),
): string | { error: string } {
  const parsed = parseFileRef(raw, inboundDir)
  if (!parsed) return { error: 'Path must be an absolute local file path.' }
  const normalized = resolve(normalize(parsed))
  if (!isAbsolute(normalized)) return { error: 'Path must be absolute.' }
  if (normalized.includes('\0')) return { error: 'Path is not allowed.' }
  return normalized
}
