import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { appendAudit, auditLine, defaultAuditPath } from './audit.mjs'
import { fingerprint, formatPreview, normalizeDraft, parseDraftJson, splitAddresses } from './draft.mjs'
import {
  FORBIDDEN_SEND_FLAGS,
  assertSendableArgs,
  buildSendArgs,
  extractMessageId,
  sendDraft,
} from './gog-send.mjs'
import { main, parseArgs, runSend } from './send.mjs'
import { SAFETY as BRIEF_SAFETY } from '../../../../maru-brief/skills/maru-brief/scripts/gog.mjs'

const SAMPLE = {
  account: 'sender@example.com',
  to: ['alice@example.com', 'bob@example.com'],
  cc: ['cc@example.com'],
  bcc: [],
  subject: 'Weekly notes',
  body: 'Hello Alice and Bob,\n\nHere are the notes.\n',
  attachments: ['/tmp/notes.pdf'],
}

test('briefing gog keeps --readonly and --gmail-no-send (send path is separate)', () => {
  assert.ok(BRIEF_SAFETY.includes('--readonly'))
  assert.ok(BRIEF_SAFETY.includes('--gmail-no-send'))
})

test('splitAddresses accepts strings and arrays', () => {
  assert.deepEqual(splitAddresses('a@example.com, b@example.com;c@example.com'), [
    'a@example.com',
    'b@example.com',
    'c@example.com',
  ])
  assert.deepEqual(splitAddresses(['a@example.com', '']), ['a@example.com'])
  assert.deepEqual(splitAddresses(undefined), [])
})

test('normalizeDraft fixes shape and rejects bad input', () => {
  const draft = normalizeDraft({
    account: ' sender@example.com ',
    to: 'alice@example.com, bob@example.com',
    subject: ' Hi ',
    body: '',
    cc: 'cc@example.com',
    attachments: '/tmp/a.pdf',
  })
  assert.deepEqual(draft, {
    account: 'sender@example.com',
    to: ['alice@example.com', 'bob@example.com'],
    cc: ['cc@example.com'],
    bcc: [],
    subject: 'Hi',
    body: '',
    attachments: ['/tmp/a.pdf'],
  })
  assert.throws(() => normalizeDraft({ account: 'x', to: ['a@example.com'], subject: 's', body: '' }), /email/)
  assert.throws(() => normalizeDraft({ account: 'a@example.com', to: [], subject: 's', body: '' }), /to/)
  assert.throws(() => normalizeDraft({ account: 'a@example.com', to: ['a@example.com'], subject: '', body: '' }), /subject/)
})

test('fingerprint changes when any draft field changes', () => {
  const base = fingerprint(normalizeDraft(SAMPLE))
  assert.equal(fingerprint(normalizeDraft(SAMPLE)), base)
  assert.notEqual(
    fingerprint(normalizeDraft({ ...SAMPLE, subject: 'Weekly notes!' })),
    base,
  )
  assert.notEqual(
    fingerprint(normalizeDraft({ ...SAMPLE, body: `${SAMPLE.body} ` })),
    base,
  )
  assert.notEqual(
    fingerprint(normalizeDraft({ ...SAMPLE, to: ['bob@example.com', 'alice@example.com'] })),
    base,
  )
})

test('formatPreview shows account, recipients, subject, body, fingerprint', () => {
  const draft = normalizeDraft(SAMPLE)
  const text = formatPreview(draft, 'abc')
  assert.match(text, /From: sender@example.com/)
  assert.match(text, /To: alice@example.com, bob@example.com/)
  assert.match(text, /Cc: cc@example.com/)
  assert.match(text, /Subject: Weekly notes/)
  assert.match(text, /Attachments: \/tmp\/notes\.pdf/)
  assert.match(text, /Fingerprint: abc/)
  assert.match(text, /Here are the notes/)
})

test('buildSendArgs never includes readonly or gmail-no-send', () => {
  const args = buildSendArgs(normalizeDraft(SAMPLE))
  assert.equal(args.includes('--readonly'), false)
  assert.equal(args.includes('--gmail-no-send'), false)
  for (const flag of FORBIDDEN_SEND_FLAGS) {
    assert.throws(() => assertSendableArgs(['gmail', 'send', flag]), new RegExp(flag))
  }
  assert.deepEqual(
    args.slice(0, 10),
    [
      '-a',
      'sender@example.com',
      'gmail',
      'send',
      '--no-input',
      '--color=never',
      '--to',
      'alice@example.com,bob@example.com',
      '--subject',
      'Weekly notes',
    ],
  )
  assert.ok(args.includes('--attach'))
  assert.ok(args.includes('/tmp/notes.pdf'))
})

test('sendDraft uses the injected mock and never calls gog', async () => {
  const seen = []
  const result = await sendDraft(normalizeDraft(SAMPLE), {
    send: async (args) => {
      seen.push(args)
      return { stdout: '{"id":"msg-1"}', messageId: 'msg-1' }
    },
  })
  assert.equal(result.messageId, 'msg-1')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].includes('--gmail-no-send'), false)
})

test('extractMessageId reads JSON and plain forms', () => {
  assert.equal(extractMessageId('{"id":"abc"}'), 'abc')
  assert.equal(extractMessageId('message id: xyz'), 'xyz')
  assert.equal(extractMessageId(''), null)
})

test('audit lines omit the body and append to a file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-mail-send-'))
  const path = join(dir, 'nested', 'audit.jsonl')
  const line = auditLine({
    at: '2026-11-17T00:00:00.000Z',
    account: 'sender@example.com',
    to: ['alice@example.com'],
    subject: 'Hi',
    fingerprint: 'fp',
    ok: true,
    messageId: 'm1',
  })
  assert.equal(line.includes('body'), false)
  appendAudit(path, {
    at: '2026-11-17T00:00:00.000Z',
    account: 'sender@example.com',
    to: ['alice@example.com'],
    subject: 'Hi',
    fingerprint: 'fp',
    ok: true,
    messageId: 'm1',
  })
  assert.equal(readFileSync(path, 'utf8'), line)
  assert.match(defaultAuditPath(), /mail-send-audit\.jsonl$/)
})

test('parseArgs requires --draft-json for send/preview', () => {
  assert.deepEqual(parseArgs(['--accounts']), { mode: 'accounts' })
  assert.throws(() => parseArgs([]), /draft-json/)
  const json = JSON.stringify(SAMPLE)
  assert.deepEqual(parseArgs(['--draft-json', json]), { mode: 'send', draftJson: json })
  assert.deepEqual(parseArgs(['--preview', '--draft-json', json]), {
    mode: 'preview',
    draftJson: json,
  })
})

test('runSend preview does not call the sender', async () => {
  let called = false
  const result = await runSend({
    mode: 'preview',
    draftJson: JSON.stringify(SAMPLE),
    send: async () => {
      called = true
      return { stdout: '' }
    },
  })
  assert.equal(called, false)
  assert.equal(result.sent, false)
  assert.equal(result.ok, true)
  assert.match(result.preview, /Weekly notes/)
})

test('runSend sends through the mock, logs success, and refuses real send under MOCK', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-mail-send-'))
  const auditPath = join(dir, 'audit.jsonl')
  const calls = []

  const ok = await runSend({
    mode: 'send',
    draftJson: JSON.stringify(SAMPLE),
    auditPath,
    send: async (args) => {
      calls.push(args)
      return { stdout: '{"id":"msg-42"}', messageId: 'msg-42' }
    },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.sent, true)
  assert.equal(ok.messageId, 'msg-42')
  assert.equal(calls.length, 1)
  const logged = JSON.parse(readFileSync(auditPath, 'utf8'))
  assert.equal(logged.ok, true)
  assert.equal(logged.account, 'sender@example.com')
  assert.deepEqual(logged.to, ['alice@example.com', 'bob@example.com'])
  assert.equal(logged.subject, 'Weekly notes')
  assert.equal(logged.messageId, 'msg-42')
  assert.equal('body' in logged, false)

  const prev = process.env.MARU_MAIL_SEND_MOCK
  process.env.MARU_MAIL_SEND_MOCK = '1'
  try {
    await assert.rejects(
      () => runSend({ mode: 'send', draftJson: JSON.stringify(SAMPLE), auditPath }),
      /MARU_MAIL_SEND_MOCK/,
    )
  } finally {
    if (prev === undefined) delete process.env.MARU_MAIL_SEND_MOCK
    else process.env.MARU_MAIL_SEND_MOCK = prev
  }
})

test('runSend records the exact error when the mock sender fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-mail-send-'))
  const auditPath = join(dir, 'audit.jsonl')
  const result = await runSend({
    mode: 'send',
    draftJson: JSON.stringify(SAMPLE),
    auditPath,
    send: async () => {
      throw new Error('gog gmail send failed: quota exceeded')
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.sent, false)
  assert.match(result.error, /quota exceeded/)
  const logged = JSON.parse(readFileSync(auditPath, 'utf8'))
  assert.equal(logged.ok, false)
  assert.match(logged.error, /quota exceeded/)
})

test('main --preview and mocked --accounts / send exit codes', async () => {
  const lines = []
  const errors = []
  const json = JSON.stringify(SAMPLE)

  const previewCode = await main(['--preview', '--draft-json', json], {
    log: (text) => lines.push(text),
    error: (text) => errors.push(text),
  })
  assert.equal(previewCode, 0)
  assert.ok(lines.some((line) => line.includes('Weekly notes')))

  const accountCode = await main(['--accounts'], {
    listAccounts: async () => ['one@example.com', 'two@example.com'],
    log: (text) => lines.push(text),
    error: (text) => errors.push(text),
  })
  assert.equal(accountCode, 0)
  assert.ok(lines.some((line) => line.includes('one@example.com')))

  const dir = mkdtempSync(join(tmpdir(), 'maru-mail-send-'))
  const sendCode = await main(['--draft-json', json], {
    auditPath: join(dir, 'a.jsonl'),
    send: async () => ({ stdout: '{"id":"m"}', messageId: 'm' }),
    log: (text) => lines.push(text),
    error: (text) => errors.push(text),
  })
  assert.equal(sendCode, 0)

  const failCode = await main(['--draft-json', json], {
    auditPath: join(dir, 'b.jsonl'),
    send: async () => {
      throw new Error('boom')
    },
    log: (text) => lines.push(text),
    error: (text) => errors.push(text),
  })
  assert.equal(failCode, 1)
  assert.ok(errors.some((line) => line.includes('boom')))
})

test('parseDraftJson reads a file-shaped payload', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-mail-send-'))
  const file = join(dir, 'draft.json')
  writeFileSync(file, JSON.stringify(SAMPLE))
  const draft = parseDraftJson(readFileSync(file, 'utf8'))
  assert.equal(draft.account, 'sender@example.com')
})
