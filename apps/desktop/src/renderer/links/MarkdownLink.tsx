import type { ReactNode } from 'react'
import { useState } from 'react'
import { httpLinkFromHref } from './httpLink'
import { LinkMenu, type LinkMenuAnchor } from './LinkMenu'
import { openLinkFromGesture } from './openLink'

export function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const url = httpLinkFromHref(href)
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<LinkMenuAnchor | null>(null)

  if (!url) {
    return <span className="md-dead-link">{children}</span>
  }

  return (
    <>
      <a
        href={url}
        className="md-link"
        rel="noreferrer noopener"
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          openLinkFromGesture(url, event.nativeEvent)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setAnchor({ x: event.clientX, y: event.clientY })
          setMenuOpen(true)
        }}
      >
        {children}
      </a>
      <LinkMenu
        url={url}
        open={menuOpen}
        anchor={anchor}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setAnchor(null)
        }}
      />
    </>
  )
}
