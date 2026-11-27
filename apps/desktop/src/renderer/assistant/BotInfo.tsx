import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Agent } from '../../shared/assistant'
import type { MemoryItemSummary } from '../../shared/memory'
import type { MemoryType } from '../../shared/memory-layout'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { EditAgentDialog } from './EditAgentDialog'
import { loadPinnedAgents, pinAgent, subscribePinnedAgents, unpinAgent } from './pinnedAgents'
import { RoutineDialog } from './RoutineDialog'
import { RoutineRow } from './RoutineRow'
import { selectRoutines } from './store'
import type { SettingsSection } from './Sidebar'
import { IconButton } from './ui'
import './bot-computer.css'

const WORK_TYPES: readonly { type: MemoryType; label: string }[] = [
  { type: 'work', label: 'work/' },
  { type: 'artifacts-code', label: 'artifacts/code/' },
  { type: 'artifacts-logs', label: 'artifacts/logs/' },
]

type WorkFiles =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'ready'
      readonly folders: readonly {
        label: string
        items: readonly MemoryItemSummary[]
        gap: boolean
      }[]
    }

function useWorkFiles(agentId: string): WorkFiles {
  const { memory } = useAssistant()
  const [files, setFiles] = useState<WorkFiles>({ status: 'loading' })
  useEffect(() => {
    if (!memory) return
    let cancelled = false
    void Promise.all(WORK_TYPES.map(({ type }) => memory.listByType(agentId, type))).then(
      (lists) => {
        if (cancelled) return
        setFiles({
          status: 'ready',
          folders: WORK_TYPES.map(({ label }, index) => {
            const list = lists[index]
            if (!list || 'error' in list) return { label, items: [], gap: true }
            return {
              label,
              items: list.items.filter((item) => !item.missing),
              gap: list.gap !== null,
            }
          }),
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [memory, agentId])
  return memory ? files : { status: 'unavailable' }
}

function WorkFilesSection({ agentId }: { agentId: string }) {
  const files = useWorkFiles(agentId)
  if (files.status === 'loading') return <p className="bot-info-note">Loading files…</p>
  if (files.status === 'unavailable') {
    return <p className="bot-info-note">Work files need the desktop app.</p>
  }
  return (
    <ul className="bot-info-folders">
      {files.folders.map((folder) => (
        <li key={folder.label}>
          <span className="bot-info-folder">{folder.label}</span>
          {folder.items.length > 0 ? (
            <ul className="bot-info-files">
              {folder.items.map((item) => (
                <li key={item.name}>{item.name}</li>
              ))}
            </ul>
          ) : (
            <span className="bot-info-note">
              {folder.gap ? 'This folder cannot be listed.' : 'Empty'}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bot-info-section" aria-label={title}>
      <h3 className="bot-info-heading">{title}</h3>
      {children}
    </section>
  )
}

export function BotInfo({
  agent,
  onClose,
  onOpenSettings,
}: {
  agent: Agent
  onClose(): void
  onOpenSettings(section: SettingsSection, memoryAgentId?: string): void
}) {
  const container = usePortalContainer()
  const state = useAssistantState()
  const now = useNow(true, 30_000)
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const pinnedIds = useSyncExternalStore(subscribePinnedAgents, loadPinnedAgents, loadPinnedAgents)
  const pinned = pinnedIds.includes(agent.id)
  const routines = selectRoutines(state).filter((routine) => routine.agentId === agent.id)
  const [editing, setEditing] = useState(false)
  const [creating, setCreating] = useState(false)

  const openMemory = () => {
    onClose()
    onOpenSettings('memory', agent.id)
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal bot-info" aria-describedby={undefined}>
            <header className="modal-header">
              <Dialog.Title className="modal-title">Bot info</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton label="Close bot info" icon="close" iconSize={16} />
              </Dialog.Close>
            </header>
            <div className="bot-info-body">
              <div className="bot-info-identity">
                <span className="bot-avatar-frame">
                  <AgentAvatar id={agent.id} name={agent.name} size="lg" />
                </span>
                <div className="bot-info-names">
                  <span className="bot-info-name">{appearance.displayName}</span>
                  {agent.title ? <span className="bot-info-title">{agent.title}</span> : null}
                </div>
                <button type="button" className="link-button" onClick={() => setEditing(true)}>
                  Edit
                </button>
              </div>
              <div className="bot-info-pin">
                <span>Pinned in the roster</span>
                <Switch.Root
                  className="switch"
                  checked={pinned}
                  onCheckedChange={(next) => (next ? pinAgent(agent.id) : unpinAgent(agent.id))}
                  aria-label="Pinned in the roster"
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </div>

              <Section title="Memory">
                <p className="bot-info-note">
                  Profile, notes, and journals belong to this bot only.
                </p>
                <button type="button" className="link-button" onClick={openMemory}>
                  Open memory
                </button>
              </Section>

              <Section title="Routines">
                {routines.length > 0 ? (
                  <ul className="rail-list">
                    {routines.map((routine) => (
                      <RoutineRow key={routine.id} routine={routine} now={now} />
                    ))}
                  </ul>
                ) : (
                  <p className="bot-info-note">No routines for this bot.</p>
                )}
                <button type="button" className="link-button" onClick={() => setCreating(true)}>
                  New routine
                </button>
                {creating && (
                  <RoutineDialog agentId={agent.id} onClose={() => setCreating(false)} />
                )}
              </Section>

              <Section title="Work files">
                <WorkFilesSection agentId={agent.id} />
              </Section>

              <Section title="Skills and tools">
                <p className="bot-info-note">Shared across all bots on this account.</p>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    onClose()
                    onOpenSettings('account')
                  }}
                >
                  Open account settings
                </button>
              </Section>
            </div>
            {editing && <EditAgentDialog agent={agent} onClose={() => setEditing(false)} />}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
