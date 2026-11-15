import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import type { MemoryApi, MemoryFile, MemorySnapshot } from '../../shared/memory'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import { Icon } from './icons'
import { Markdown } from './Markdown'
import { selectCurrentAgent } from './store'

type Mode = 'edit' | 'preview'

type Draft = {
  content: string
  mode: Mode
  status: string | null
  saving: boolean
  confirm: boolean
}

function emptyDraft(content: string): Draft {
  return { content, mode: 'preview', status: null, saving: false, confirm: false }
}

function FileEditor({
  file,
  canWrite,
  readOnlyReason,
  api,
  agentId,
  onReloaded,
}: {
  file: MemoryFile
  canWrite: boolean
  readOnlyReason: string | null
  api: MemoryApi
  agentId: string
  onReloaded: (next: MemoryFile) => void
}) {
  const container = usePortalContainer()
  const [draft, setDraft] = useState(() => emptyDraft(file.content))
  const dirty = draft.content !== file.content

  useEffect(() => {
    setDraft(emptyDraft(file.content))
  }, [file.name, file.hash, file.content])

  const save = async () => {
    setDraft((current) => ({ ...current, saving: true, confirm: false, status: null }))
    const result = await api.save({
      agentId,
      name: file.name,
      content: draft.content,
      expectedHash: file.hash,
    })
    if (result.ok) {
      onReloaded(result.file)
      setDraft({ ...emptyDraft(result.file.content), status: 'Saved.' })
      return
    }
    if (result.code === 'conflict') {
      onReloaded(result.file)
      setDraft({
        ...emptyDraft(result.file.content),
        status: 'Changed on the Gateway. Reloaded the latest copy.',
      })
      return
    }
    setDraft((current) => ({
      ...current,
      saving: false,
      status: result.reason,
    }))
  }

  return (
    <section className="memory-file" aria-labelledby={`memory-${file.name}`}>
      <header className="memory-file-header">
        <h3 className="rail-card-title" id={`memory-${file.name}`}>
          <Icon name="file" size={14} />
          {file.name}
          {file.missing && <span className="memory-missing">missing</span>}
        </h3>
        <div className="filter-chips" role="group" aria-label={`${file.name} view`}>
          <button
            type="button"
            className="filter-chip"
            aria-pressed={draft.mode === 'edit'}
            disabled={!canWrite}
            onClick={() => setDraft((current) => ({ ...current, mode: 'edit' }))}
          >
            Edit
          </button>
          <button
            type="button"
            className="filter-chip"
            aria-pressed={draft.mode === 'preview'}
            onClick={() => setDraft((current) => ({ ...current, mode: 'preview' }))}
          >
            Preview
          </button>
        </div>
      </header>
      {draft.mode === 'edit' && canWrite ? (
        <textarea
          className="memory-editor"
          value={draft.content}
          spellCheck={false}
          aria-label={`Edit ${file.name}`}
          onChange={(event) =>
            setDraft((current) => ({ ...current, content: event.target.value, status: null }))
          }
        />
      ) : draft.content.trim() ? (
        <div className="memory-preview">
          <Markdown text={draft.content} />
        </div>
      ) : (
        <p className="rail-empty">
          {file.missing ? 'No file yet on the Gateway.' : 'This file is empty.'}
        </p>
      )}
      <footer className="memory-file-footer">
        {readOnlyReason && <p className="memory-note">{readOnlyReason}</p>}
        {draft.status && (
          <p className="memory-note" role="status">
            {draft.status}
          </p>
        )}
        {canWrite && (
          <div className="memory-actions">
            <button
              type="button"
              className="text-button"
              disabled={!dirty || draft.saving}
              onClick={() => setDraft((current) => ({ ...current, content: file.content, status: null }))}
            >
              Reset
            </button>
            <Dialog.Root
              open={draft.confirm}
              onOpenChange={(open) =>
                setDraft((current) => ({ ...current, confirm: open && dirty && !current.saving }))
              }
            >
              <Dialog.Trigger asChild>
                <button
                  type="button"
                  className="text-button"
                  data-variant="primary"
                  disabled={!dirty || draft.saving}
                >
                  {draft.saving ? 'Saving…' : 'Save'}
                </button>
              </Dialog.Trigger>
              <Dialog.Portal container={container}>
                <Dialog.Overlay className="scrim" data-align="center">
                  <Dialog.Content className="memory-dialog">
                    <Dialog.Title className="memory-dialog-title">Save {file.name}?</Dialog.Title>
                    <Dialog.Description className="memory-dialog-description">
                      Maru writes this file through the Gateway. A change on the server since you
                      opened it will reload instead of overwriting.
                    </Dialog.Description>
                    <div className="memory-dialog-actions">
                      <Dialog.Close asChild>
                        <button type="button" className="text-button">
                          Cancel
                        </button>
                      </Dialog.Close>
                      <button
                        type="button"
                        className="text-button"
                        data-variant="primary"
                        onClick={() => void save()}
                      >
                        Save
                      </button>
                    </div>
                  </Dialog.Content>
                </Dialog.Overlay>
              </Dialog.Portal>
            </Dialog.Root>
          </div>
        )}
      </footer>
    </section>
  )
}

function JournalList({ journals }: { journals: readonly MemoryFile[] }) {
  const [open, setOpen] = useState<string | null>(journals[0]?.name ?? null)
  if (journals.length === 0) {
    return <p className="rail-empty">No recent journal entries.</p>
  }
  return (
    <ul className="memory-journals">
      {journals.map((journal) => {
        const expanded = open === journal.name
        return (
          <li key={journal.name} className="memory-journal">
            <button
              type="button"
              className="memory-journal-toggle"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : journal.name)}
            >
              <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
              {journal.name.replace(/^memory\//, '')}
            </button>
            {expanded && (
              <div className="memory-preview">
                {journal.content.trim() ? (
                  <Markdown text={journal.content} />
                ) : (
                  <p className="rail-empty">Empty journal day.</p>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function applyFile(snapshot: MemorySnapshot, file: MemoryFile): MemorySnapshot {
  if (file.kind === 'profile') return { ...snapshot, profile: file }
  if (file.kind === 'notes') return { ...snapshot, notes: file }
  return {
    ...snapshot,
    journals: snapshot.journals.map((journal) => (journal.name === file.name ? file : journal)),
  }
}

export function MemoryPanel() {
  const { memory: api } = useAssistant()
  const state = useAssistantState()
  const agent = selectCurrentAgent(state)
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!agent || !api) {
      setSnapshot(null)
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    void api.load(agent.id).then((result) => {
      if (cancelled) return
      setLoading(false)
      if ('error' in result) {
        setSnapshot(null)
        setError(result.error)
        return
      }
      setSnapshot(result)
    })
    return () => {
      cancelled = true
    }
  }, [agent?.id, api])

  if (!agent) {
    return <p className="rail-empty">Select an agent to view its profile and memory.</p>
  }
  if (!api) {
    return <p className="rail-empty">Memory needs the desktop app.</p>
  }
  if (loading && !snapshot) {
    return <p className="rail-empty">Loading memory…</p>
  }
  if (error) {
    return (
      <p className="rail-empty" role="alert">
        {error}
      </p>
    )
  }
  if (!snapshot) return null

  const canWrite = snapshot.access.canWrite
  const readOnlyReason = snapshot.access.canWrite ? null : snapshot.access.reason

  return (
    <div className="rail-cards memory-panel">
      {readOnlyReason && (
        <p className="memory-banner" role="status">
          {readOnlyReason}
        </p>
      )}
      <FileEditor
        file={snapshot.profile}
        canWrite={canWrite}
        readOnlyReason={null}
        api={api}
        agentId={agent.id}
        onReloaded={(file) => setSnapshot((current) => (current ? applyFile(current, file) : current))}
      />
      <FileEditor
        file={snapshot.notes}
        canWrite={canWrite}
        readOnlyReason={null}
        api={api}
        agentId={agent.id}
        onReloaded={(file) => setSnapshot((current) => (current ? applyFile(current, file) : current))}
      />
      <section className="memory-file" aria-labelledby="memory-journals">
        <h3 className="rail-card-title" id="memory-journals">
          <Icon name="clock" size={14} />
          Recent journal
        </h3>
        <JournalList journals={snapshot.journals} />
      </section>
    </div>
  )
}
