export function workerTranscriptKey(conversationId: string): string {
  return `worker:${conversationId}`
}
