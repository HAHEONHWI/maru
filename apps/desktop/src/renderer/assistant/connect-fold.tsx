import * as Collapsible from '@radix-ui/react-collapsible'
import type { ReactNode } from 'react'
import { Icon } from './icons'

export function Fold({
  title,
  label = title,
  summary,
  section = false,
  children,
}: {
  title: string
  label?: string
  summary?: string
  section?: boolean
  children: ReactNode
}) {
  return (
    <Collapsible.Root asChild>
      <section
        className={section ? 'connect-apps-section connect-fold' : 'connect-fold'}
        aria-label={label}
      >
        <Collapsible.Trigger className="connect-fold-toggle">
          <span className="connect-fold-title">{title}</span>
          {summary ? <span className="connect-fold-summary">{summary}</span> : null}
          <Icon name="chevronRight" />
        </Collapsible.Trigger>
        <Collapsible.Content className="connect-fold-body">{children}</Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
