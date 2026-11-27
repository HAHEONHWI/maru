/** `usage.list` over IPC. The renderer keeps this shape and does not import the protocol package. */

export const USAGE_CHANNEL = 'usage:list'

export type UsageAgentName = 'claude' | 'codex' | 'cursor' | 'grok' | 'antigravity'

export type UsageLimitView = {
  readonly name: string
  readonly usedPercent: number
  readonly resetsAt: string | null
  readonly window: number | null
}

/** One seat of an agent: a device, or several devices signed in to the same account. */
export type UsageAgentView = {
  readonly agent: UsageAgentName
  readonly device: string
  /** Every device of a merged seat. Absent when the seat is one device. */
  readonly devices?: readonly string[]
  /** The sign-in the CLI reported, when known. */
  readonly account?: string
  /** A joined device that did not answer: `checkedAt` is its last reading. */
  readonly offline?: boolean
  readonly plan: string | null
  readonly limits: readonly UsageLimitView[]
  readonly unknown: string | null
  readonly checkedAt: string
}

export type UsageListView = {
  readonly agents: readonly UsageAgentView[]
  readonly checkedAt: string
}

/** `ok: false` when the server is disconnected or does not have the method. `reason` has no file path. */
export type UsageListResult =
  | { readonly ok: true; readonly list: UsageListView }
  | { readonly ok: false; readonly reason: string }

export type UsageApi = {
  list(refresh: boolean): Promise<UsageListResult>
}
