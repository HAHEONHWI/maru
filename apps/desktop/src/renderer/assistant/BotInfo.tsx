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
import { useT } from '../i18n'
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
  const t = useT()
  const files = useWorkFiles(agentId)
  if (files.status === 'loading')
    return <p className="bot-info-note">{t('sidebar.info.loadingFiles')}</p>
  if (files.status === 'unavailable') {
    return <p className="bot-info-note">{t('sidebar.info.workFilesNeedDesktop')}</p>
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
              {folder.gap ? t('sidebar.info.folderUnlisted') : t('sidebar.info.empty')}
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
  const t = useT()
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
              <Dialog.Title className="modal-title">{t('sidebar.botInfo')}</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton label={t('sidebar.info.close')} icon="close" iconSize={16} />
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
                  {t('common.edit')}
                </button>
              </div>
              <div className="bot-info-pin">
                <span>{t('sidebar.info.pinned')}</span>
                <Switch.Root
                  className="switch"
                  checked={pinned}
                  onCheckedChange={(next) => (next ? pinAgent(agent.id) : unpinAgent(agent.id))}
                  aria-label={t('sidebar.info.pinned')}
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </div>

              <Section title={t('sidebar.info.memory')}>
                <p className="bot-info-note">{t('sidebar.info.memoryNote')}</p>
                <button type="button" className="link-button" onClick={openMemory}>
                  {t('sidebar.info.openMemory')}
                </button>
              </Section>

              <Section title={t('sidebar.info.routines')}>
                {routines.length > 0 ? (
                  <ul className="rail-list">
                    {routines.map((routine) => (
                      <RoutineRow key={routine.id} routine={routine} now={now} />
                    ))}
                  </ul>
                ) : (
                  <p className="bot-info-note">{t('sidebar.info.noRoutines')}</p>
                )}
                <button type="button" className="link-button" onClick={() => setCreating(true)}>
                  {t('sidebar.info.newRoutine')}
                </button>
                {creating && (
                  <RoutineDialog agentId={agent.id} onClose={() => setCreating(false)} />
                )}
              </Section>

              <Section title={t('sidebar.info.workFiles')}>
                <WorkFilesSection agentId={agent.id} />
              </Section>

              <Section title={t('sidebar.info.skills')}>
                <p className="bot-info-note">{t('sidebar.info.skillsNote')}</p>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    onClose()
                    onOpenSettings('account')
                  }}
                >
                  {t('sidebar.info.openAccountSettings')}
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
