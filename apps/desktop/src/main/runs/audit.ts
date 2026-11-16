import { appendFile, chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SessionKey } from '../../shared/runs'

/** Metadata only (spec 0003). Input content is never recorded, only its size. */
export interface RunsAuditEntry {
  readonly action:
    'attach' | 'detach' | 'control' | 'stop' | 'launch' | 'open-terminal' | 'close-terminal'
  readonly key: SessionKey
  readonly detail: Readonly<Record<string, string | number | boolean>>
}

export type RunsAudit = (entry: RunsAuditEntry) => Promise<void>

export function createRunsAudit(file: string, now: () => Date = () => new Date()): RunsAudit {
  let queue = mkdir(dirname(file), { recursive: true, mode: 0o700 }).then(() =>
    chmod(dirname(file), 0o700),
  )
  return ({ action, key, detail }) => {
    const at = now().toISOString()
    const line = JSON.stringify({ at, action, key, client: 'desktop', detail })
    queue = queue
      .then(() => appendFile(file, `${line}\n`, { mode: 0o600 }))
      .catch((error: unknown) => console.error('runs audit write failed', error))
    return queue
  }
}
