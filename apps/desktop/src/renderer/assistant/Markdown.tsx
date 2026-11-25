import {
  Children,
  createContext,
  createElement,
  memo,
  useContext,
  useEffect,
  useMemo,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import type { GroupMemberName } from '../../shared/groupRouting'
import { MarkdownLink } from '../links/MarkdownLink'
import { retainCodeBlockSelectAll } from './codeBlockSelect'
import { MentionText } from './MentionText'

/** Only `~~text~~` strikes through: a single `~` is a range ("3~5"), not markup. */
const remarkPlugins: Options['remarkPlugins'] = [[remarkGfm, { singleTilde: false }]]
/**
 * react-markdown builds a new processor for every render, and attaching `rehypeHighlight` to one
 * registers all of its languages again. One highlighter is built here and shared by every message.
 */
const highlight = rehypeHighlight()
const rehypePlugins = [() => highlight]

const BlockquoteContext = createContext(false)

function MarkdownPre({
  node: _node,
  ...props
}: ComponentPropsWithoutRef<'pre'> & { node?: unknown }) {
  return (
    // The block is not a form field. Tab stops here so select-all can stay inside it.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <pre {...props} tabIndex={0} />
  )
}

function MarkdownTable({
  node: _node,
  ...props
}: ComponentPropsWithoutRef<'table'> & { node?: unknown }) {
  return (
    <div className="markdown-table">
      <table {...props} />
    </div>
  )
}

const baseComponents: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  img: ({ alt }) => <span className="md-image-alt">{alt ? `[${alt}]` : '[image]'}</span>,
  pre: MarkdownPre,
  table: MarkdownTable,
}

function renderWithMentions(children: ReactNode, members: readonly GroupMemberName[]): ReactNode {
  return Children.map(children, (child) =>
    typeof child === 'string' ? <MentionText text={child} members={members} /> : child,
  )
}

function mentionNode<T extends 'p' | 'li' | 'td' | 'th' | 'strong' | 'em' | 'del'>(
  tag: T,
  members: readonly GroupMemberName[],
) {
  return function MentionNode({
    children,
    node: _node,
    ...props
  }: ComponentPropsWithoutRef<T> & { node?: unknown }) {
    const quoted = useContext(BlockquoteContext)
    return createElement(tag, props, quoted ? children : renderWithMentions(children, members))
  }
}

function mentionComponents(members: readonly GroupMemberName[]): Components {
  return {
    ...baseComponents,
    blockquote: ({ children, node: _node, ...props }) => (
      <blockquote {...props}>
        <BlockquoteContext.Provider value={true}>{children}</BlockquoteContext.Provider>
      </blockquote>
    ),
    p: mentionNode('p', members),
    li: mentionNode('li', members),
    td: mentionNode('td', members),
    th: mentionNode('th', members),
    strong: mentionNode('strong', members),
    em: mentionNode('em', members),
    del: mentionNode('del', members),
  }
}

export const Markdown = memo(function Markdown({
  text,
  mentionMembers,
}: {
  text: string
  mentionMembers?: readonly GroupMemberName[]
}) {
  const components = useMemo(
    () =>
      mentionMembers && mentionMembers.length > 0
        ? mentionComponents(mentionMembers)
        : baseComponents,
    [mentionMembers],
  )
  useEffect(() => retainCodeBlockSelectAll(), [])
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
