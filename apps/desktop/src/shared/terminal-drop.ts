import { t } from './i18n'
import { limitLabel } from './media-upload'

export const TERMINAL_DROP_MAX_FILES = 20

export const DROP_TTL_MS = 24 * 60 * 60 * 1000

export type TerminalDropFile = {
  readonly name: string
  readonly bytes: Uint8Array
  readonly png: boolean
}

export type TerminalDropInput = {
  readonly paths: readonly string[]
  readonly files: readonly TerminalDropFile[]
}

export type TerminalDropTarget =
  | { readonly kind: 'session'; readonly key: string }
  | { readonly kind: 'here' }
  | { readonly kind: 'ssh'; readonly host: string }

export type TerminalDropResult =
  | { readonly ok: true; readonly text: string; readonly warning?: string }
  | { readonly ok: false; readonly reason: string }

export function overLimitReason(names: readonly string[], limit: number): string {
  const listed = names.filter((name) => name !== '')
  const files = listed.length > 0 ? listed.join(', ') : t('runs.drop.thatFile')
  return t('runs.drop.overLimit', {
    files,
    limit: limitLabel(limit),
    count: Math.max(1, listed.length),
  })
}
