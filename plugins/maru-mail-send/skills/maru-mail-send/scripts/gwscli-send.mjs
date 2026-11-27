import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const FORBIDDEN_SEND_FLAGS = new Set(['--readonly', '--gmail-no-send'])

export function assertSendableArgs(args) {
  for (const arg of args) {
    const flag = arg.split('=')[0]
    if (FORBIDDEN_SEND_FLAGS.has(flag)) {
      throw new Error(`refusing to send with ${flag} (use maru-brief for read-only mail)`)
    }
  }
  return args
}

export function buildSendArgs(draft) {
  const args = [
    '-a',
    draft.account,
    'gmail',
    'send',
    '--no-input',
    '--color=never',
    '--to',
    draft.to.join(','),
    '--subject',
    draft.subject,
    '--body',
    draft.body,
  ]
  if (draft.cc.length) args.push('--cc', draft.cc.join(','))
  if (draft.bcc.length) args.push('--bcc', draft.bcc.join(','))
  for (const path of draft.attachments) {
    args.push('--attach', path)
  }
  return assertSendableArgs(args)
}

export async function listAccounts(deps = {}) {
  const runGog =
    deps.runGog ??
    (async (args) => {
      const { stdout } = await run(process.env.MARU_GOG_BIN ?? 'gog', args, {
        maxBuffer: 1024 * 1024,
        timeout: 30_000,
      })
      return stdout
    })
  const out = await runGog(['--no-input', '--color=never', 'auth', 'list', '-p'])
  return out
    .split('\n')
    .map((line) => line.split('\t')[0]?.trim())
    .filter(Boolean)
}

export async function sendDraft(draft, deps = {}) {
  const args = buildSendArgs(draft)
  if (deps.send) {
    const result = await deps.send(args)
    return { stdout: result.stdout ?? '', messageId: result.messageId ?? null }
  }
  try {
    const { stdout } = await run(process.env.MARU_GOG_BIN ?? 'gog', args, {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120_000,
    })
    return { stdout, messageId: extractMessageId(stdout) }
  } catch (error) {
    const reason = error.killed
      ? 'timed out'
      : error.stderr?.trim().split('\n')[0] || error.message || `exit ${error.code}`
    throw new Error(`gog gmail send failed: ${reason}`)
  }
}

export function extractMessageId(stdout) {
  const text = stdout.trim()
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed?.id === 'string') return parsed.id
    if (typeof parsed?.messageId === 'string') return parsed.messageId
    if (typeof parsed?.result?.id === 'string') return parsed.result.id
  } catch {}
  const match = text.match(/\b(?:message[_ ]?id|id)[=:\s]+([A-Za-z0-9_<@.-]+)/i)
  return match?.[1] ?? null
}
