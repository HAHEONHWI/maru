import type { MediaSizeResult } from '../../shared/media-size'

const GIB = 1024 * 1024 * 1024

export function readFakeMediaSize(search: string): MediaSizeResult | null {
  const params = new URLSearchParams(search)
  if (params.get('fake') !== '1') return null
  const kind = params.get('fakeMediaSize')
  if (kind === 'error') return { ok: false }
  if (kind === 'empty') return { ok: true, size: { files: 0, bytes: 0 } }
  if (kind === 'large') return { ok: true, size: { files: 128, bytes: Math.round(5.3 * GIB) } }
  return null
}
