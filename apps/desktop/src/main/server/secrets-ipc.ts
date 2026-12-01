import { randomUUID } from 'node:crypto'
import type { IpcMain } from 'electron'
import { parseSecretAnswer, SECRETS_CHANNELS, type SecretAnswerResult } from '../../shared/secrets'
import type { ServerAccountSource } from './accounts'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export function registerSecretsIpc(deps: {
  ipc: IpcMainLike
  source: Pick<ServerAccountSource, 'call'>
  getWindow: () => { webContents: unknown } | null
  newKey?: () => string
}): () => void {
  const newKey = deps.newKey ?? randomUUID
  deps.ipc.handle(
    SECRETS_CHANNELS.answer,
    async (event, raw: unknown): Promise<SecretAnswerResult> => {
      if (event.sender !== deps.getWindow()?.webContents) {
        return { ok: false, message: 'Unknown sender.' }
      }
      const answer = parseSecretAnswer(raw)
      if (!answer) return { ok: false, message: 'Unknown answer.' }
      try {
        const card = await deps.source.call('secret.answer', { ...answer, key: newKey() })
        return { ok: true, outcome: card.outcome ?? null }
      } catch (failure) {
        return { ok: false, message: failure instanceof Error ? failure.message : String(failure) }
      }
    },
  )
  return () => deps.ipc.removeHandler(SECRETS_CHANNELS.answer)
}
