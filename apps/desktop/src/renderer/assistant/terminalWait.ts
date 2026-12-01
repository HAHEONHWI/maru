import type { Message } from '../../shared/assistant'

export function waitingOnTerminal(messages: readonly Message[] | null): boolean {
  return (messages ?? []).some((message) => message.run?.exec && message.run.outcome === null)
}
