import type { RunsApi } from './runs'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly runs: RunsApi
}
