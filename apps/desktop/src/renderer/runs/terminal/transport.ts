import type { AttachResult, ConnectionStatus } from '../../../shared/runs'
import type { TerminalDropInput, TerminalDropResult } from '../../../shared/terminal-drop'

export interface TerminalTransport {
  attach(cols: number, rows: number): Promise<AttachResult>
  detach(): void
  input(data: string): void
  resize(cols: number, rows: number): void
  scroll(lines: number): void
  onData(callback: (data: string) => void): () => void
  onStatus(callback: (status: ConnectionStatus) => void): () => void
  copy(text: string): Promise<void>
  readClipboard(): Promise<string>
  placeDrop(input: TerminalDropInput): Promise<TerminalDropResult>
}

export type TerminalSession =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'live'; readonly status: ConnectionStatus }
  | { readonly kind: 'log' }
  | { readonly kind: 'error'; readonly reason: string }
