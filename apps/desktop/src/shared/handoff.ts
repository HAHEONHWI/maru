import {
  HANDOFF_MODES,
  type FeatureMissing,
  type HandoffMode,
  type HandoffRoute,
} from '@chaeyn/maru-protocol'

export const HANDOFF_CHANNELS = {
  answer: 'handoff:answer',
  undo: 'handoff:undo',
  setMode: 'handoff:set-mode',
} as const

export type HandoffChoice = 'hand' | 'keep'

export type HandoffResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'offline' | 'failed'; error: string }
  | { ok: false; code: 'outdated'; error: string; missing: FeatureMissing }

export type HandoffApi = {
  answer(message: string, choice: HandoffChoice): Promise<HandoffResult<HandoffRoute>>
  undo(message: string, bot: string): Promise<HandoffResult<HandoffRoute>>
  setMode(bot: string, mode: HandoffMode | null): Promise<HandoffResult<HandoffMode | null>>
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}

export function parseHandoffAnswer(
  message: unknown,
  choice: unknown,
): { message: string; choice: HandoffChoice } | null {
  return isId(message) && (choice === 'hand' || choice === 'keep') ? { message, choice } : null
}

export function parseHandoffUndo(
  message: unknown,
  bot: unknown,
): { message: string; bot: string } | null {
  return isId(message) && isId(bot) ? { message, bot } : null
}

export function parseHandoffMode(
  bot: unknown,
  mode: unknown,
): { bot: string; mode: HandoffMode | null } | null {
  if (!isId(bot)) return null
  if (mode === null) return { bot, mode }
  const known = HANDOFF_MODES.find((value) => value === mode)
  return known ? { bot, mode: known } : null
}
