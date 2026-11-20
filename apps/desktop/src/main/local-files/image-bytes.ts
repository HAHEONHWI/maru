import { readFile } from 'node:fs/promises'
import { CLIPBOARD_MAX_IMAGE_BYTES } from '../../shared/clipboard'
import { parseGatewayMediaPath, parseServerMediaRef } from '../../shared/local-files'
import type { GatewayMediaResult } from './gateway-media'
import { resolveLocalFile } from './paths'

export type LocalImageBytes = { ok: true; bytes: Buffer } | { ok: false; error: string }

/**
 * Reads the full bytes of a local image or Gateway media ref (fetched into the
 * media cache) so main can put the original bitmap on the clipboard.
 */
export async function readLocalImageBytes(
  raw: string,
  gatewayMedia?: (ref: string) => Promise<GatewayMediaResult>,
  serverMedia?: (ref: string) => Promise<GatewayMediaResult>,
): Promise<LocalImageBytes> {
  let path: unknown = raw
  if (parseServerMediaRef(raw)) {
    if (!serverMedia) return { ok: false, error: 'Not connected to a Maru Server.' }
    const cached = await serverMedia(raw)
    if (!cached.ok) return cached
    path = cached.path
  } else if (parseGatewayMediaPath(raw)) {
    if (!gatewayMedia) return { ok: false, error: 'Not connected to a Gateway.' }
    const cached = await gatewayMedia(raw)
    if (!cached.ok) return cached
    path = cached.path
  }
  const resolved = resolveLocalFile(path)
  if (typeof resolved === 'string') return { ok: false, error: resolved }
  if (resolved.size > CLIPBOARD_MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Image is too large to copy.' }
  }
  try {
    return { ok: true, bytes: await readFile(resolved.path) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
