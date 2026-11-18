import { nativeImage } from 'electron'
import {
  PREVIEW_MAX_EDGE,
  THUMB_MAX_BYTES,
  THUMB_MAX_EDGE,
  type LocalFileThumbnailResult,
} from '../../shared/local-files'
import { resolveLocalFile } from './paths'

export function createLocalThumbnail(
  rawPath: unknown,
  maxEdgeRaw: unknown = THUMB_MAX_EDGE,
): LocalFileThumbnailResult {
  const resolved = resolveLocalFile(rawPath)
  if (typeof resolved === 'string') return { ok: false, error: resolved }

  const maxEdge =
    typeof maxEdgeRaw === 'number' && Number.isFinite(maxEdgeRaw) && maxEdgeRaw > 0
      ? Math.min(Math.floor(maxEdgeRaw), PREVIEW_MAX_EDGE)
      : THUMB_MAX_EDGE

  if (resolved.size > THUMB_MAX_BYTES) {
    return { ok: false, error: 'Image is too large to preview.' }
  }

  let image = nativeImage.createFromPath(resolved.path)
  if (image.isEmpty()) return { ok: false, error: 'Could not read this image.' }

  const size = image.getSize()
  if (size.width <= 0 || size.height <= 0) {
    return { ok: false, error: 'Could not read this image.' }
  }

  const longest = Math.max(size.width, size.height)
  if (longest > maxEdge) {
    const scale = maxEdge / longest
    image = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'better',
    })
  }

  const png = image.toPNG()
  const out = image.getSize()
  return {
    ok: true,
    url: `data:image/png;base64,${png.toString('base64')}`,
    width: out.width,
    height: out.height,
  }
}
