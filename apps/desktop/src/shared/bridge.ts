import type { ApprovalsApi } from './approvals'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly approvals: ApprovalsApi
}
