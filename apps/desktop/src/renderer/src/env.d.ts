import type { MaruBridge } from '../../shared/bridge'

declare global {
  interface Window {
    readonly maru: MaruBridge
  }
}
