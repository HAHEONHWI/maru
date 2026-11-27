import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

export const SEND_COMMAND = ['gmail', 'send_message']
export const ATTACHMENT_LIMIT = 1024 * 1024

const EMAILS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

export function buildSendArgs(draft, read = readFileSync) {
  const args = [
    ...SEND_COMMAND,
    `--to=${JSON.stringify(draft.to)}`,
    `--subject=${draft.subject}`,
    `--body=${draft.body}`,
  ]
  if (draft.cc.length) args.push(`--cc=${JSON.stringify(draft.cc)}`)
  if (draft.bcc.length) args.push(`--bcc=${JSON.stringify(draft.bcc)}`)
  if (draft.attachments.length) {
    let total = 0
    const files = draft.attachments.map((path) => {
      const content = read(path)
      total += content.length
      return { filename: basename(path), content: Buffer.from(content).toString('base64') }
    })
    if (total > ATTACHMENT_LIMIT) {
      throw new Error('attachments over 1 MB: put a Drive link in the body instead')
    }
    args.push(`--attachments=${JSON.stringify(files)}`)
  }
  return args
}

export function runGwscli(args, { confirm = false, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.MARU_GWSCLI_BIN ?? 'gwscli', args, {
      env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`gwscli ${args.slice(0, 2).join(' ')}: timed out`))
    }, timeout)
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout })
      else {
        const reason = stderr.trim().split('\n').at(-1) || `exit ${code}`
        reject(new Error(`gwscli ${args.slice(0, 2).join(' ')} failed: ${reason}`))
      }
    })
    child.stdin.end(confirm ? 'ALLOW_ONCE\n' : '')
  })
}

export async function listAccounts(deps = {}) {
  const run = deps.run ?? runGwscli
  const { stdout } = await run(['auth', 'status'], {})
  return [...new Set(stdout.match(EMAILS) ?? [])].map((email) => email.toLowerCase())
}

export async function sendDraft(draft, deps = {}) {
  const args = buildSendArgs(draft, deps.read)
  if (deps.send) {
    const result = await deps.send(args)
    return { stdout: result.stdout ?? '', messageId: result.messageId ?? null }
  }
  const accounts = await listAccounts(deps)
  if (accounts.length > 0 && !accounts.includes(draft.account.toLowerCase())) {
    throw new Error(`gwscli is signed in as ${accounts.join(', ')}, not ${draft.account}`)
  }
  const run = deps.run ?? runGwscli
  const { stdout } = await run(args, { confirm: true })
  return { stdout, messageId: extractMessageId(stdout) }
}

export function extractMessageId(stdout) {
  const text = stdout.trim()
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed?.id === 'string') return parsed.id
    if (typeof parsed?.messageId === 'string') return parsed.messageId
    if (typeof parsed?.result?.id === 'string') return parsed.result.id
    if (typeof parsed?.message?.id === 'string') return parsed.message.id
  } catch {}
  const match = text.match(/\b(?:message[_ ]?id|id)[=:\s]+([A-Za-z0-9_<@.-]+)/i)
  return match?.[1] ?? null
}
