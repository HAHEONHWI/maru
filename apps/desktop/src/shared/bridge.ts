import type { AssistantApi } from './assistant'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly assistant: AssistantApi
}
