import type { MediaSizeResult } from '../../shared/media-size'
import { isFake } from '../assistant/demoMode'

const GIB = 1024 * 1024 * 1024

export function readFakeMediaSize(search: string): MediaSizeResult | null {
  const params = new URLSearchParams(search)
  if (!isFake(params.get('fake'))) return null
  const kind = params.get('fakeMediaSize')
  if (kind === 'error') return { ok: false }
  if (kind === 'empty') return { ok: true, size: { files: 0, bytes: 0 } }
  if (kind === 'large') return { ok: true, size: { files: 128, bytes: Math.round(5.3 * GIB) } }
  return null
}
