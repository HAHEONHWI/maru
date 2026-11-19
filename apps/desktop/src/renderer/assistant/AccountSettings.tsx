import { useEffect, useState, type ReactNode } from 'react'
import type {
  AccountCapabilities,
  AccountList,
  AccountSkillState,
} from '../../shared/account-capabilities'
import { useAssistant, useAssistantState } from './context'
import { ModelAccountsSettings } from './ModelAccountsSettings'
import { ModelFallbackSettings } from './ModelFallbackSettings'
import { SubscriptionsSettings } from './SubscriptionsSettings'
import { Group, Row } from './ui'

const SKILL_STATE_LABEL: Record<AccountSkillState, string | null> = {
  ready: null,
  disabled: 'Off',
  unavailable: 'Unavailable',
}

function ListGroup<T>({
  title,
  list,
  noun,
  children,
}: {
  title: string
  list: AccountList<T> | null
  noun: string
  children(items: readonly T[]): ReactNode
}) {
  let body: ReactNode
  if (!list) body = <p className="settings-empty">Loading {noun} from the Gateway…</p>
  else if (!list.ok) body = <p className="settings-empty">{list.error}</p>
  else if (list.items.length === 0) body = <p className="settings-empty">No {noun} yet.</p>
  else body = children(list.items)
  return <Group title={title}>{body}</Group>
}

export function AccountSettings({ onOpenConnection }: { onOpenConnection?(): void } = {}) {
  const { store } = useAssistant()
  const connected = useAssistantState().index.connection.kind === 'connected'
  const [capabilities, setCapabilities] = useState<AccountCapabilities | null>(null)

  useEffect(() => {
    let live = true
    void store.accountCapabilities().then((next) => {
      if (live) setCapabilities(next)
    })
    return () => {
      live = false
    }
  }, [store, connected])

  return (
    <>
      <p className="settings-lede">
        Shared across all bots. Every bot uses these tools, skills, and model accounts.
      </p>
      <SubscriptionsSettings onOpenConnection={onOpenConnection} />
      <ListGroup title="Tools" noun="tools" list={capabilities?.tools ?? null}>
        {(groups) =>
          groups.map((group) => (
            <Row
              key={group.id}
              label={group.label}
              description={group.tools.map((tool) => tool.label).join(', ')}
            >
              <span className="settings-value">
                {group.tools.length === 1 ? '1 tool' : `${group.tools.length} tools`}
              </span>
            </Row>
          ))
        }
      </ListGroup>
      <ListGroup title="Skills" noun="skills" list={capabilities?.skills ?? null}>
        {(skills) =>
          skills.map((skill) => (
            <Row key={skill.name} label={skill.name} description={skill.description ?? ''}>
              {SKILL_STATE_LABEL[skill.state] && (
                <span className="settings-value">{SKILL_STATE_LABEL[skill.state]}</span>
              )}
            </Row>
          ))
        }
      </ListGroup>
      <ModelAccountsSettings />
      <ModelFallbackSettings />
    </>
  )
}
