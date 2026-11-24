/** Session key for a Worker transcript. It stays out of the sidebar chat list. */
export function workerTranscriptKey(conversationId: string): string {
  return `worker:${conversationId}`
}
