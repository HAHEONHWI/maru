/** One transcript row that can be written into an export. */
export type ExportMessage = {
  readonly role: string
  readonly text: string
}

function heading(role: string): string {
  if (role === 'user') return 'You'
  if (role === 'assistant') return 'Assistant'
  return 'System'
}

/** Markdown for a conversation. Tool rows and blank text are left out. */
export function conversationMarkdown(messages: readonly ExportMessage[]): string {
  const blocks = messages.flatMap((message) => {
    if (message.role === 'tool') return []
    const text = message.text.trim()
    if (!text) return []
    return [`## ${heading(message.role)}\n\n${text}`]
  })
  if (blocks.length === 0) return ''
  return `${blocks.join('\n\n')}\n`
}

/** Save the transcript through the documents dialog. False when there is no bridge or the person cancels. */
export async function exportConversationFile(name: string, markdown: string): Promise<boolean> {
  if (typeof window === 'undefined') return false
  const documents = window.maru?.documents
  if (!documents) return false
  return documents.exportMarkdown(name, markdown)
}
