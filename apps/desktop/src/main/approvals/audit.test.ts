import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { auditLine, createFileAudit, type AuditRecord } from './audit'

const record: AuditRecord = {
  ts: '2026-11-15T09:00:00.000Z',
  id: 'e1',
  kind: 'exec',
  decision: 'allow-once',
  by: 'maru',
}

describe('auditLine', () => {
  it('writes only the audit fields, even when the record carries request data', () => {
    const withRequest = { ...record, action: 'npm test', env: { TEST_SECRET: 'synthetic' } }
    const line = auditLine(withRequest)
    expect(line.endsWith('\n')).toBe(true)
    expect(Object.keys(JSON.parse(line) as object)).toEqual(['ts', 'id', 'kind', 'decision', 'by'])
    expect(line).not.toContain('synthetic')
  })
})

describe('createFileAudit', () => {
  let dir = ''
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('appends one JSON line per record to an owner-only file', () => {
    dir = mkdtempSync(join(tmpdir(), 'maru-audit-'))
    const path = join(dir, 'approvals-audit.jsonl')
    const append = createFileAudit(path)
    append(record)
    append({ ...record, id: 'e2', decision: 'timeout', by: 'expiry' })
    const lines = readFileSync(path, 'utf8').trim().split('\n')
    expect(lines.map((line) => JSON.parse(line) as AuditRecord)).toEqual([
      record,
      { ...record, id: 'e2', decision: 'timeout', by: 'expiry' },
    ])
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})
