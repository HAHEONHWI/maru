import type { RunsApi } from './runs'
import type { ApprovalsApi } from './approvals'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly runs: RunsApi
  readonly approvals: ApprovalsApi
}
