import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import type { MemoryApi, MemoryFile, MemoryType, MemoryTypeList } from '../../shared/memory'
import {
  MEMORY_TYPE_TABS,
  formatBytes,
  formatUpdatedAt,
  isEpisodicRetention,
  type EpisodicRetention,
  type MemoryHistoryEntry,
  type MemorySettingsTab,
} from '../../shared/memory-prefs'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import {
  appendMemoryHistory,
  loadMemoryHistory,
  loadMemoryPrefs,
  removeMemoryHistoryEntry,
  setEpisodicRetention,
} from './memoryPrefs'
import { runOptimisticMutation } from './optimisticMutation'
import { ChoiceMenu } from './ChatControls'
import { Group, Row } from './ui'

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

const TYPE_TABS = MEMORY_TYPE_TABS.filter((tab) => tab.id !== 'history')

function itemCount(count: number): string {
  return count === 1 ? '1 item' : `${count} items`
}

function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function ConfirmDelete({
  label,
  confirmWord,
  extraCodeAck,
  server,
  busy,
  onCancel,
  onConfirm,
}: {
  label: string
  confirmWord: string
  server: boolean
  extraCodeAck?: boolean
  busy: boolean
  onCancel(): void
  onConfirm(): void
}) {
  const container = usePortalContainer()
  const [typed, setTyped] = useState('')
  const [codeAck, setCodeAck] = useState(false)
  const ready =
    typed.trim().toLowerCase() === confirmWord.toLowerCase() && (!extraCodeAck || codeAck)
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal memory-confirm-dialog" aria-describedby={undefined}>
            <Dialog.Title className="modal-title">Delete {label}</Dialog.Title>
            <p className="settings-row-description">
              Type <strong>{confirmWord}</strong> to confirm.{' '}
              {server
                ? 'This deletes the files on Maru Server. The shared profile is cleared instead.'
                : 'This clears the file content through the Gateway; true unlink still needs an upstream delete RPC.'}
            </p>
            {extraCodeAck && (
              <label className="settings-row">
                <input
                  type="checkbox"
                  checked={codeAck}
                  onChange={(event) => setCodeAck(event.target.checked)}
                />
                <span>I understand this clears code artifacts for this bot.</span>
              </label>
            )}
            <input
              className="url-input"
              aria-label={`Type ${confirmWord} to confirm`}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <div className="inline-controls">
              <button type="button" className="text-button" onClick={onCancel} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={!ready || busy}
                onClick={onConfirm}
              >
                Delete
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ItemEditor({
  api,
  agentId,
  file,
  canWrite,
  server,
  onClose,
  onSaved,
}: {
  api: MemoryApi
  agentId: string
  file: MemoryFile
  canWrite: boolean
  server: boolean
  onClose(): void
  onSaved(file: MemoryFile): void
}) {
  const container = usePortalContainer()
  const [content, setContent] = useState(file.content)
  const [mode, setMode] = useState<'edit' | 'preview'>('preview')
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = content !== file.content

  const save = async () => {
    if (!canWrite) return
    setBusy(true)
    setStatus(null)
    const previous = file.content
    const previousHash = file.hash
    const result = await api.save({
      agentId,
      name: file.name,
      content,
      expectedHash: file.hash,
    })
    setBusy(false)
    if (result.ok) {
      appendMemoryHistory({
        id: `hist-${Date.now()}`,
        at: Date.now(),
        agentId,
        name: file.name,
        type: file.memoryType ?? 'facts',
        action: 'save',
        source: 'user',
        previousContent: previous,
        previousHash,
      })
      onSaved(result.file)
      setStatus({ text: 'Saved.', failed: false })
      return
    }
    if (result.code === 'conflict') {
      onSaved(result.file)
      setContent(result.file.content)
      setStatus({
        text: `Changed on ${server ? 'Maru Server' : 'the Gateway'}. Reloaded the latest copy.`,
        failed: true,
      })
      return
    }
    setStatus({ text: `Not saved: ${result.reason}`, failed: true })
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal memory-editor-dialog" aria-describedby={undefined}>
            <header className="modal-header">
              <Dialog.Title className="modal-title">{file.name}</Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  Close
                </button>
              </Dialog.Close>
            </header>
            <div className="filter-chips" role="group" aria-label="View mode">
              <button
                type="button"
                className="filter-chip"
                aria-pressed={mode === 'edit'}
                disabled={!canWrite}
                onClick={() => setMode('edit')}
              >
                Edit
              </button>
              <button
                type="button"
                className="filter-chip"
                aria-pressed={mode === 'preview'}
                onClick={() => setMode('preview')}
              >
                Preview
              </button>
            </div>
            {mode === 'edit' ? (
              <textarea
                className="memory-editor"
                aria-label={`Edit ${file.name}`}
                value={content}
                onChange={(event) => setContent(event.target.value)}
                spellCheck={false}
              />
            ) : (
              <Suspense fallback={<p className="runs-note">Loading preview…</p>}>
                <div className="memory-preview">
                  <Markdown text={content || '_Empty._'} />
                </div>
              </Suspense>
            )}
            {status && (
              <p className="settings-row-description" role={status.failed ? 'alert' : 'status'}>
                {status.text}
              </p>
            )}
            <div className="inline-controls">
              <button type="button" className="text-button" onClick={onClose}>
                Close
              </button>
              {canWrite && (
                <button
                  type="button"
                  className="text-button"
                  data-variant="primary"
                  disabled={!dirty || busy}
                  onClick={() => void save()}
                >
                  Save
                </button>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function TypePanel({
  api,
  agentId,
  type,
  canWrite,
  writeReason,
  server,
}: {
  api: MemoryApi
  agentId: string
  type: MemoryType
  canWrite: boolean
  writeReason: string | null
  server: boolean
}) {
  const [listed, setListed] = useState<MemoryTypeList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<MemoryFile | null>(null)
  const [confirm, setConfirm] = useState<'item' | 'all' | null>(null)
  const [pendingName, setPendingName] = useState<string | null>(null)
  const [busy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const prefs = loadMemoryPrefs(agentId)

  const reload = useCallback(async () => {
    const result = await api.listByType(agentId, type)
    if ('error' in result) {
      setError(result.error)
      setListed(null)
      return
    }
    setError(null)
    setListed(result)
  }, [api, agentId, type])

  useEffect(() => {
    let cancelled = false
    void api.listByType(agentId, type).then((result) => {
      if (cancelled) return
      if ('error' in result) {
        setError(result.error)
        setListed(null)
        return
      }
      setError(null)
      setListed(result)
    })
    return () => {
      cancelled = true
    }
  }, [api, agentId, type])

  const openItem = async (name: string) => {
    const file = await api.read(agentId, name)
    if ('error' in file) {
      setStatus(file.error)
      return
    }
    setEditing(file)
  }

  const exportAll = async () => {
    if (!listed || listed.items.length === 0) return
    const chunks: string[] = []
    for (const item of listed.items) {
      const file = await api.read(agentId, item.name)
      if ('error' in file) continue
      chunks.push(`# ${item.name}\n\n${file.content}\n`)
    }
    downloadText(`${agentId}-${type}.md`, chunks.join('\n---\n\n'))
    setStatus('Exported.')
  }

  const clearItem = async (name: string) => {
    const current = await api.read(agentId, name)
    if ('error' in current) {
      setStatus(current.error)
      return
    }
    const previous = listed
    setConfirm(null)
    setPendingName(null)
    setStatus(`Clearing ${name}…`)
    if (listed) {
      setListed({
        ...listed,
        items: listed.items.filter((item) => item.name !== name),
        totalBytes: Math.max(
          0,
          listed.totalBytes - (listed.items.find((item) => item.name === name)?.size ?? 0),
        ),
      })
    }
    const ok = await runOptimisticMutation({
      failureLabel: `Couldn't clear ${name}`,
      apply() {
        return previous
      },
      rollback(snapshot) {
        setListed(snapshot)
      },
      commit: async () => {
        const result = await api.deleteItem({
          agentId,
          name,
          expectedHash: current.hash,
        })
        if (!result.ok) {
          return {
            ok: false as const,
            error: result.code === 'unsupported' ? result.reason : result.code,
          }
        }
        return { ok: true as const }
      },
    })
    if (!ok) {
      setStatus(null)
      return
    }
    appendMemoryHistory({
      id: `hist-${Date.now()}`,
      at: Date.now(),
      agentId,
      name,
      type,
      action: 'clear',
      source: 'user',
      previousContent: current.content,
      previousHash: current.hash,
    })
    setStatus(`Cleared ${name}.`)
  }

  const clearAll = () => {
    const previous = listed
    setConfirm(null)
    setStatus('Clearing…')
    if (listed) setListed({ ...listed, items: [], totalBytes: 0 })
    void runOptimisticMutation({
      failureLabel: `Couldn't clear ${type}`,
      apply() {
        return previous
      },
      rollback(snapshot) {
        setListed(snapshot)
      },
      commit: async () => {
        const result = await api.deleteType({ agentId, type })
        if (!result.ok) {
          return {
            ok: false as const,
            error: result.code === 'unsupported' ? result.reason : result.reason,
          }
        }
        appendMemoryHistory({
          id: `hist-${Date.now()}`,
          at: Date.now(),
          agentId,
          name: `*:${type}`,
          type,
          action: 'clear',
          source: 'user',
        })
        setStatus(`Cleared ${result.cleared.length} file(s).`)
        return { ok: true as const }
      },
    }).then((ok) => {
      if (!ok) setStatus(null)
    })
  }

  const onRetention = (value: string) => {
    if (!isEpisodicRetention(value)) return
    setEpisodicRetention(agentId, value)
    setStatus(`Episodic retention set to ${value}.`)
  }

  const tabMeta = TYPE_TABS.find((tab) => tab.id === type)

  return (
    <div className="memory-settings-panel">
      <div className="settings-card">
        <Row
          label={tabMeta?.label ?? type}
          description={
            listed
              ? `${itemCount(listed.items.length)} · ${formatBytes(listed.totalBytes)}`
              : 'Loading…'
          }
        >
          <div className="settings-row-actions">
            <button type="button" className="text-button" onClick={() => void reload()}>
              Refresh
            </button>
            <button
              type="button"
              className="text-button"
              disabled={!listed || listed.items.length === 0}
              onClick={() => void exportAll()}
            >
              Export
            </button>
            {canWrite && (
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={!listed || listed.items.length === 0}
                onClick={() => setConfirm('all')}
              >
                Delete all
              </button>
            )}
          </div>
        </Row>
        {!canWrite && writeReason && <p className="settings-card-note">{writeReason}</p>}
        {server && type === 'profile' && (
          <p className="settings-card-note">Every Maru Server bot reads this one profile.</p>
        )}
        {listed?.gap && (
          <p className="settings-card-note">
            Gateway gap: {listed.gap}. Maru can manage allowlisted OpenClaw files today; this type
            needs a workspace file RPC (spec 0020).
          </p>
        )}
        {error && <p className="settings-card-note">{error}</p>}
        {status && <p className="settings-card-note">{status}</p>}
      </div>

      {type === 'episodic' && (
        <Group title="Retention">
          <Row
            label="Episodic retention"
            description="Applied by background cleanup after dreaming has had a chance to promote keepers."
          >
            <RadioGroup.Root
              className="segmented"
              value={prefs.episodicRetention}
              onValueChange={onRetention}
              aria-label="Episodic retention"
              orientation="horizontal"
            >
              {(['never', '30', '90'] as EpisodicRetention[]).map((value) => (
                <RadioGroup.Item key={value} value={value} className="segment">
                  {value === 'never' ? 'Never' : `${value} days`}
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </Row>
        </Group>
      )}

      {(type === 'artifacts-logs' || type === 'artifacts-cache') && (
        <Group title="Cleanup thresholds">
          <p className="settings-row-description">
            Cache: drop unused after {prefs.cleanup.cacheUnusedDays} days or above{' '}
            {formatBytes(prefs.cleanup.cacheMaxBytes)}. Logs: keep {prefs.cleanup.logsKeepDays}{' '}
            days, max {formatBytes(prefs.cleanup.logsMaxBytes)}. Editable thresholds ship with the
            cleanup scheduler (part 4).
          </p>
        </Group>
      )}

      <ul className="memory-settings-list">
        {(listed?.items ?? []).map((item) => (
          <li key={item.name} className="memory-settings-item">
            <div className="memory-settings-item-text">
              <div className="settings-row-label">{item.name}</div>
              <div className="settings-row-description">
                {formatBytes(item.size)} · {formatUpdatedAt(item.updatedAtMs)}
                {item.missing ? ' · missing' : ''}
              </div>
            </div>
            <div className="settings-row-actions">
              <button
                type="button"
                className="text-button"
                onClick={() => void openItem(item.name)}
              >
                View
              </button>
              {canWrite && !item.missing && (
                <button
                  type="button"
                  className="text-button"
                  data-variant="danger"
                  onClick={() => {
                    setPendingName(item.name)
                    setConfirm('item')
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          </li>
        ))}
        {listed && listed.items.length === 0 && !listed.gap && (
          <li className="settings-row-description">No files for this type yet.</li>
        )}
      </ul>

      {editing && (
        <ItemEditor
          api={api}
          agentId={agentId}
          file={editing}
          canWrite={canWrite}
          server={server}
          onClose={() => setEditing(null)}
          onSaved={(file) => {
            setEditing(file)
            void reload()
          }}
        />
      )}
      {confirm === 'item' && pendingName && (
        <ConfirmDelete
          label={pendingName}
          confirmWord={pendingName.split('/').pop() ?? pendingName}
          extraCodeAck={type === 'artifacts-code'}
          server={server}
          busy={busy}
          onCancel={() => {
            setConfirm(null)
            setPendingName(null)
          }}
          onConfirm={() => void clearItem(pendingName)}
        />
      )}
      {confirm === 'all' && (
        <ConfirmDelete
          label={`all ${tabMeta?.label ?? type}`}
          confirmWord={tabMeta?.label ?? type}
          extraCodeAck={type === 'artifacts-code'}
          server={server}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void clearAll()}
        />
      )}
    </div>
  )
}

function HistoryPanel({
  api,
  agentId,
  canWrite,
}: {
  api: MemoryApi
  agentId: string
  canWrite: boolean
}) {
  const [entries, setEntries] = useState(() => loadMemoryHistory(agentId))
  const [status, setStatus] = useState<string | null>(null)

  const refreshHistory = () => setEntries(loadMemoryHistory(agentId))

  const undo = async (entry: MemoryHistoryEntry) => {
    if (!canWrite || entry.previousContent === undefined) {
      setStatus('Nothing to undo for this entry.')
      return
    }
    const current = await api.read(agentId, entry.name)
    if ('error' in current) {
      setStatus(current.error)
      return
    }
    const result = await api.save({
      agentId,
      name: entry.name,
      content: entry.previousContent,
      expectedHash: current.missing ? null : current.hash,
    })
    if (!result.ok) {
      setStatus(result.code === 'conflict' ? 'Conflict on undo.' : result.reason)
      return
    }
    appendMemoryHistory({
      id: `hist-${Date.now()}`,
      at: Date.now(),
      agentId,
      name: entry.name,
      type: entry.type,
      action: 'undo',
      source: 'user',
      previousContent: current.content,
      previousHash: current.hash,
    })
    removeMemoryHistoryEntry(agentId, entry.id)
    refreshHistory()
    setStatus(`Restored ${entry.name}.`)
  }

  return (
    <div className="memory-settings-panel">
      <p className="settings-row-description">
        Maru records edits and clears made from this Settings page. Gateway-side dreaming rewrites
        are not listed until history.log is writable.
      </p>
      {status && <p className="settings-row-description">{status}</p>}
      <ul className="memory-settings-list">
        {entries.map((entry) => (
          <li key={entry.id} className="memory-settings-item">
            <div className="memory-settings-item-text">
              <div className="settings-row-label">
                {entry.action} · {entry.name}
              </div>
              <div className="settings-row-description">{formatUpdatedAt(entry.at)}</div>
            </div>
            {canWrite &&
              entry.previousContent !== undefined &&
              entry.name !== `*:${entry.type}` && (
                <button type="button" className="text-button" onClick={() => void undo(entry)}>
                  Undo
                </button>
              )}
          </li>
        ))}
        {entries.length === 0 && (
          <li className="settings-row-description">No local history for this bot yet.</li>
        )}
      </ul>
    </div>
  )
}

export function MemorySettings() {
  const { memory } = useAssistant()
  const agents = useAssistantState().index.agents
  const [agentId, setAgentId] = useState('')
  const [tab, setTab] = useState<MemorySettingsTab>('profile')
  const [migrateStatus, setMigrateStatus] = useState<string | null>(null)
  const [writeReason, setWriteReason] = useState<string | null>(null)
  const [canWrite, setCanWrite] = useState(false)

  const selectedAgentId =
    agentId && agents.some((agent) => agent.id === agentId) ? agentId : (agents[0]?.id ?? '')
  const server = agents.find((agent) => agent.id === selectedAgentId)?.backend === 'maru-server'

  useEffect(() => {
    if (!memory || !selectedAgentId) return
    let cancelled = false
    void memory.load(selectedAgentId).then((snapshot) => {
      if (cancelled) return
      if ('error' in snapshot) {
        setCanWrite(false)
        setWriteReason(snapshot.error)
        return
      }
      setCanWrite(snapshot.access.canWrite)
      setWriteReason(snapshot.access.canWrite ? null : snapshot.access.reason)
    })
    return () => {
      cancelled = true
    }
  }, [memory, selectedAgentId])

  const agentOptions = useMemo(
    () => agents.map((agent) => ({ id: agent.id, label: agent.name })),
    [agents],
  )

  if (!memory) {
    return (
      <p className="settings-row-description">
        Memory settings need the desktop app connected to a Gateway.
      </p>
    )
  }

  if (agents.length === 0 || !selectedAgentId) {
    return <p className="settings-row-description">No bots yet. Connect to the Gateway first.</p>
  }

  const migrate = async () => {
    setMigrateStatus('Migrating…')
    const result = await memory.migrate(selectedAgentId)
    if ('error' in result) {
      setMigrateStatus(result.error)
      return
    }
    appendMemoryHistory({
      id: `hist-${Date.now()}`,
      at: Date.now(),
      agentId: selectedAgentId,
      name: 'migration',
      type: 'profile',
      action: 'migrate',
      source: 'user',
    })
    const copied = result.copied.length
    const skipped = result.skipped.length
    const gaps = result.gaps.length ? `; gaps: ${result.gaps.join(', ')}` : ''
    setMigrateStatus(`Copied ${copied}, skipped ${skipped}${gaps}. Legacy files were kept.`)
  }

  return (
    <section className="memory-settings" aria-label="Memory">
      <Group title="Bot">
        <Row
          label="Bot"
          description={
            server
              ? 'Memory files live in the bot folder on Maru Server.'
              : 'Memory and artifacts are per bot workspace.'
          }
        >
          <ChoiceMenu
            name="Bot"
            text={agentOptions.find((agent) => agent.id === selectedAgentId)?.label ?? 'Pick a bot'}
            availability={{ ok: true }}
            items={agentOptions}
            value={selectedAgentId}
            align="end"
            side="bottom"
            onSelect={setAgentId}
          />
        </Row>
        <Row label="Type" description="Which memory or artifact files to show.">
          <ChoiceMenu
            name="Memory type"
            text={MEMORY_TYPE_TABS.find((candidate) => candidate.id === tab)?.label ?? tab}
            availability={{ ok: true }}
            items={MEMORY_TYPE_TABS.map((candidate) => ({
              id: candidate.id,
              label: candidate.label,
            }))}
            value={tab}
            align="end"
            side="bottom"
            onSelect={(id) => {
              const next = MEMORY_TYPE_TABS.find((candidate) => candidate.id === id)
              if (next) setTab(next.id)
            }}
          />
        </Row>
        {!server && (
          <Row
            label="Legacy files"
            description="Copies legacy OpenClaw files into the new layout. The originals stay."
          >
            <button
              type="button"
              className="text-button"
              disabled={!canWrite}
              onClick={() => void migrate()}
            >
              Run migration
            </button>
          </Row>
        )}
        {migrateStatus && (
          <p className="settings-card-note" role="status">
            {migrateStatus}
          </p>
        )}
      </Group>

      {tab === 'history' ? (
        <HistoryPanel
          key={selectedAgentId}
          api={memory}
          agentId={selectedAgentId}
          canWrite={canWrite}
        />
      ) : (
        <TypePanel
          api={memory}
          agentId={selectedAgentId}
          type={tab}
          canWrite={canWrite}
          writeReason={writeReason}
          server={server}
        />
      )}
    </section>
  )
}
