import type { AttachResult, ConnectionStatus } from '../../../shared/runs'

/**
 * What the terminal engine needs from whatever it is connected to. The live
 * run viewer passes the runs bridge; the M2 terminal pane can pass a shell.
 */
export interface TerminalTransport {
  attach(cols: number, rows: number): Promise<AttachResult>
  detach(): void
  input(data: string): void
  resize(cols: number, rows: number): void
  /** Negative scrolls back into history, positive scrolls forward. */
  scroll(lines: number): void
  onData(callback: (data: string) => void): () => void
  onStatus(callback: (status: ConnectionStatus) => void): () => void
  copy(text: string): Promise<void>
  readClipboard(): Promise<string>
}

export type TerminalSession =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'live'; readonly status: ConnectionStatus }
  | { readonly kind: 'log' }
  | { readonly kind: 'error'; readonly reason: string }
