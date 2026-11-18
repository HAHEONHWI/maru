import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '../links/MarkdownLink'

const remarkPlugins = [remarkGfm]
/**
 * react-markdown builds a new processor for every render, and attaching `rehypeHighlight` to one
 * registers all of its languages again. One highlighter is built here and shared by every message.
 */
const highlight = rehypeHighlight()
const rehypePlugins = [() => highlight]

const components: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  img: ({ alt }) => <span className="md-image-alt">{alt ? `[${alt}]` : '[image]'}</span>,
}

/** Renders Gateway text as Markdown. Raw HTML stays escaped (ADR 0004). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
