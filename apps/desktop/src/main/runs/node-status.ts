import type { NodeStatus } from '../../shared/runs'

interface NodeRow {
  readonly displayName: string | null
  readonly connected: boolean
  readonly paired: boolean
  readonly approvalState: string | null
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

function parseRows(payload: unknown): NodeRow[] {
  const nodes = (payload as { nodes?: unknown } | null)?.nodes
  if (!Array.isArray(nodes)) return []
  return nodes.flatMap((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return []
    const row = raw as Record<string, unknown>
    if (!text(row.nodeId)) return []
    return [
      {
        displayName: text(row.displayName) || null,
        connected: row.connected === true,
        paired: row.paired === true,
        approvalState: text(row.approvalState) || null,
      },
    ]
  })
}

/** `MacBook-Pro.local` and `macbook-pro` name the same machine. */
export function sameMachine(name: string, hostname: string): boolean {
  const norm = (value: string) =>
    value
      .toLowerCase()
      .replace(/\.local$/, '')
      .replace(/[\s_]+/g, '-')
  return norm(name) === norm(hostname)
}

/**
 * The Gateway knows nodes by device, and this app's operator device is not
 * the node device of the OpenClaw app on the same Mac. The node's display
 * name defaults to the computer name, so that is what matches.
 */
export function nodeStatusFrom(payload: unknown, hostname: string): NodeStatus {
  const rows = parseRows(payload).filter(
    (row) => row.displayName && sameMachine(row.displayName, hostname),
  )
  const row = rows.find((r) => r.connected) ?? rows.find((r) => r.paired) ?? rows[0]
  if (!row?.paired) return { kind: 'not-paired', hostname }
  return {
    kind: 'paired',
    name: row.displayName ?? hostname,
    connected: row.connected,
    pendingApproval: row.approvalState?.startsWith('pending') ?? false,
  }
}

export function nodeStatusProblem(error: unknown): NodeStatus {
  const message = error instanceof Error ? error.message : String(error)
  if (/scope|forbidden|permission|unauthori[sz]ed/i.test(message)) {
    return {
      kind: 'unavailable',
      reason: 'The Gateway did not allow reading its node list. It needs operator.read.',
    }
  }
  if (/not connected/i.test(message)) {
    return { kind: 'unavailable', reason: 'Connect to the Gateway to see node pairing.' }
  }
  return { kind: 'unavailable', reason: 'Could not read the Gateway’s node list.' }
}
