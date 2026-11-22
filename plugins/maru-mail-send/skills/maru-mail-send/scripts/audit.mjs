import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Default audit log path (outside the repo). Override with MARU_MAIL_SEND_AUDIT.
 * @returns {string}
 */
export function defaultAuditPath() {
  return (
    process.env.MARU_MAIL_SEND_AUDIT ??
    `${process.env.HOME ?? ''}/.local/state/maru/mail-send-audit.jsonl`
  )
}

/**
 * One sent-mail audit line. Body is never logged.
 * @param {{
 *   at?: string,
 *   account: string,
 *   to: string[],
 *   cc?: string[],
 *   bcc?: string[],
 *   subject: string,
 *   fingerprint: string,
 *   ok: boolean,
 *   error?: string | null,
 *   messageId?: string | null,
 * }} entry
 * @returns {string}
 */
export function auditLine(entry) {
  return `${JSON.stringify({
    at: entry.at ?? new Date().toISOString(),
    account: entry.account,
    to: entry.to,
    cc: entry.cc ?? [],
    bcc: entry.bcc ?? [],
    subject: entry.subject,
    fingerprint: entry.fingerprint,
    ok: entry.ok,
    error: entry.error ?? null,
    messageId: entry.messageId ?? null,
  })}\n`
}

/**
 * Append a sent-mail audit record. Creates parent dirs as needed.
 * @param {string} path
 * @param {Parameters<typeof auditLine>[0]} entry
 */
export function appendAudit(path, entry) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  appendFileSync(path, auditLine(entry), { mode: 0o600 })
}
