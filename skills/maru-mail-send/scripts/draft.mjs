import { createHash } from 'node:crypto'

/** @typedef {{
 *   account: string,
 *   to: string[],
 *   cc: string[],
 *   bcc: string[],
 *   subject: string,
 *   body: string,
 *   attachments: string[],
 * }} MailDraft */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Split a recipient field into trimmed addresses.
 * Accepts a string (comma/semicolon separated), an array, or undefined.
 * @param {unknown} value
 * @returns {string[]}
 */
export function splitAddresses(value) {
  if (value == null || value === '') return []
  const parts = Array.isArray(value) ? value : String(value).split(/[,;]/)
  return parts.map((part) => String(part).trim()).filter(Boolean)
}

/**
 * Normalize and validate a draft. Throws on missing or invalid fields.
 * Output key order is fixed so fingerprints stay stable.
 * @param {unknown} input
 * @returns {MailDraft}
 */
export function normalizeDraft(input) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('draft must be a JSON object')
  }
  const raw = /** @type {Record<string, unknown>} */ (input)
  const account = String(raw.account ?? '').trim()
  if (!account) throw new Error('draft.account is required')
  if (!EMAIL.test(account)) throw new Error(`draft.account is not an email: ${account}`)

  const to = splitAddresses(raw.to)
  if (to.length === 0) throw new Error('draft.to needs at least one recipient')
  for (const address of to) {
    if (!EMAIL.test(address)) throw new Error(`draft.to has an invalid address: ${address}`)
  }

  const cc = splitAddresses(raw.cc)
  const bcc = splitAddresses(raw.bcc)
  for (const address of [...cc, ...bcc]) {
    if (!EMAIL.test(address)) throw new Error(`cc/bcc has an invalid address: ${address}`)
  }

  const subject = String(raw.subject ?? '').trim()
  if (!subject) throw new Error('draft.subject is required')

  if (raw.body == null) throw new Error('draft.body is required (use an empty string if needed)')
  const body = String(raw.body)

  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.map((item) => String(item).trim()).filter(Boolean)
    : raw.attachments
      ? [String(raw.attachments).trim()].filter(Boolean)
      : []

  return { account, to, cc, bcc, subject, body, attachments }
}

/**
 * Stable fingerprint of the exact draft that must be approved.
 * Any edit changes the hash, so a new approval is required.
 * @param {MailDraft} draft
 * @returns {string}
 */
export function fingerprint(draft) {
  const canonical = JSON.stringify({
    account: draft.account,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    body: draft.body,
    attachments: draft.attachments,
  })
  return createHash('sha256').update(canonical).digest('hex')
}

/**
 * Human-readable draft for chat and for the approvals UI (via --draft-json).
 * @param {MailDraft} draft
 * @param {string} [hash]
 * @returns {string}
 */
export function formatPreview(draft, hash = fingerprint(draft)) {
  const lines = [
    `From: ${draft.account}`,
    `To: ${draft.to.join(', ')}`,
  ]
  if (draft.cc.length) lines.push(`Cc: ${draft.cc.join(', ')}`)
  if (draft.bcc.length) lines.push(`Bcc: ${draft.bcc.join(', ')}`)
  lines.push(`Subject: ${draft.subject}`)
  if (draft.attachments.length) {
    lines.push(`Attachments: ${draft.attachments.join(', ')}`)
  }
  lines.push(`Fingerprint: ${hash}`)
  lines.push('')
  lines.push(draft.body || '(empty body)')
  return lines.join('\n')
}

/**
 * Parse draft JSON from a string.
 * @param {string} text
 * @returns {MailDraft}
 */
export function parseDraftJson(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`draft JSON is invalid: ${error instanceof Error ? error.message : error}`)
  }
  return normalizeDraft(parsed)
}
