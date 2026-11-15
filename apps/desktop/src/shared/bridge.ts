import type { AssistantApi } from './assistant'
import type { ApprovalsApi } from './approvals'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly assistant: AssistantApi
  readonly approvals: ApprovalsApi
}
