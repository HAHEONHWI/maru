import * as Y from 'yjs'

export type DocumentMarkdown = {
  readonly title: string
  readonly markdown: string
  readonly fileName: string
}

/** Title and body of a cached Yjs document, as one Markdown file. */
export function documentMarkdown(bytes: Uint8Array): DocumentMarkdown {
  const doc = new Y.Doc()
  try {
    if (bytes.byteLength > 0) Y.applyUpdate(doc, bytes)
    const title = doc.getText('title').toString().trim() || 'Untitled'
    const body = doc.getText('body').toString()
    const markdown = body.length > 0 ? `# ${title}\n\n${body}\n` : `# ${title}\n`
    return { title, markdown, fileName: markdownFileName(title) }
  } finally {
    doc.destroy()
  }
}

export function markdownFileName(title: string): string {
  const base =
    title
      .split(/[/\\]/)
      .pop()
      ?.replace(/[\r\n]/g, ' ')
      .trim() || 'Untitled'
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`
}
