import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useState, type FormEvent } from 'react'
import type { WorkerEngineOption, WorkerStartOptions } from '../../shared/jobs'
import { useAssistant, usePortalContainer } from './context'
import { botComputerStore } from './botComputerModel'
import { Icon } from './icons'
import { IconButton } from './ui'

const ENGINE_STATUS_LABEL: Record<Exclude<WorkerEngineOption['status'], 'ready'>, string> = {
  'signed-out': 'Signed out',
  unavailable: 'Unavailable',
}

const DEVICE_KIND_LABEL = {
  primary: 'Primary',
  ssh: 'SSH',
} as const

type LoadState =
  | { kind: 'loading' }
  | { kind: 'failed'; error: string }
  | { kind: 'ready'; options: WorkerStartOptions }

function StartWorkerForm({
  agentId,
  agentName,
  busy,
  onBusyChange,
  onClose,
}: {
  agentId: string
  agentName: string
  busy: boolean
  onBusyChange(busy: boolean): void
  onClose(): void
}) {
  const { workers: api } = useAssistant()
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' })
  const [prompt, setPrompt] = useState('')
  const [title, setTitle] = useState('')
  const [device, setDevice] = useState('')
  const [chosenEngine, setChosenEngine] = useState('')
  const [folder, setFolder] = useState('')
  const [error, setError] = useState<string | null>(null)
  const ids = {
    prompt: useId(),
    title: useId(),
    device: useId(),
    engine: useId(),
    folder: useId(),
  }

  useEffect(() => {
    if (!api?.startOptions) return
    let active = true
    void api
      .startOptions()
      .then((options) => {
        if (!active) return
        setLoad({ kind: 'ready', options })
        setDevice('')
        setFolder(options.defaultFolder ?? '')
        const firstReady = options.engines.find((candidate) => candidate.status === 'ready')
        setChosenEngine(firstReady?.id ?? '')
      })
      .catch((failed: unknown) => {
        if (!active) return
        setLoad({
          kind: 'failed',
          error: failed instanceof Error ? failed.message : String(failed),
        })
      })
    return () => {
      active = false
    }
  }, [api])

  const options = load.kind === 'ready' ? load.options : null
  const readyEngines = options
    ? options.engines.filter((candidate) => candidate.status === 'ready')
    : []
  const selectedEngine = readyEngines.some((candidate) => candidate.id === chosenEngine)
    ? chosenEngine
    : (readyEngines[0]?.id ?? '')
  const canSubmit =
    Boolean(api?.start) &&
    !busy &&
    load.kind === 'ready' &&
    prompt.trim().length > 0 &&
    selectedEngine !== ''

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!api?.start || !canSubmit) return
    onBusyChange(true)
    setError(null)
    const result = await api.start({
      agentId,
      prompt: prompt.trim(),
      engine: selectedEngine,
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(device ? { device } : {}),
      ...(folder.trim() ? { folder: folder.trim() } : {}),
    })
    onBusyChange(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onClose()
    botComputerStore.open(agentId, 'preview', { kind: 'worker', workerId: result.worker.id })
  }

  return (
    <>
      <header className="worker-start-header">
        <div className="worker-start-heading">
          <Dialog.Title className="worker-start-title">New Worker</Dialog.Title>
          <p className="worker-start-owner">Runs under {agentName}</p>
        </div>
        <Dialog.Close asChild>
          <IconButton label="Close" icon="close" iconSize={16} disabled={busy} />
        </Dialog.Close>
      </header>

      {load.kind === 'loading' ? (
        <p className="worker-start-status" role="status">
          Loading devices and engines…
        </p>
      ) : load.kind === 'failed' ? (
        <p className="worker-start-error" role="alert">
          {load.error}
        </p>
      ) : (
        <form className="worker-start-form" onSubmit={(event) => void submit(event)}>
          <div className="worker-start-field">
            <label htmlFor={ids.prompt} className="worker-start-label">
              Prompt
            </label>
            <textarea
              id={ids.prompt}
              className="worker-start-textarea"
              rows={3}
              placeholder="Describe what the Worker should do…"
              value={prompt}
              disabled={busy}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </div>

          <div className="worker-start-field">
            <label htmlFor={ids.title} className="worker-start-label">
              Title
            </label>
            <input
              id={ids.title}
              type="text"
              className="worker-start-input"
              placeholder="Optional short title"
              value={title}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="worker-start-field">
            <span id={ids.device} className="worker-start-label">
              Device
            </span>
            <RadioGroup.Root
              className="worker-choice-group"
              aria-labelledby={ids.device}
              value={device}
              onValueChange={setDevice}
            >
              <RadioGroup.Item value="" className="worker-choice" disabled={busy}>
                <span className="worker-choice-main">
                  <Icon name="computer" size={12} />
                  <span className="worker-choice-label">Automatic</span>
                </span>
                <span className="worker-choice-note">Pins or free memory</span>
              </RadioGroup.Item>
              {load.options.devices.map((candidate) => (
                <RadioGroup.Item
                  key={candidate.id}
                  value={candidate.id}
                  className="worker-choice"
                  disabled={busy}
                >
                  <span className="worker-choice-main">
                    <Icon name="computer" size={12} />
                    <span className="worker-choice-label">{candidate.name}</span>
                  </span>
                  <span className="worker-choice-note">{DEVICE_KIND_LABEL[candidate.kind]}</span>
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </div>

          <div className="worker-start-field">
            <span id={ids.engine} className="worker-start-label">
              Engine
            </span>
            <RadioGroup.Root
              className="worker-choice-group"
              aria-labelledby={ids.engine}
              value={selectedEngine}
              onValueChange={setChosenEngine}
            >
              {load.options.engines.map((candidate) => {
                const disabled = busy || candidate.status !== 'ready'
                const note =
                  candidate.status === 'ready'
                    ? 'Ready'
                    : (candidate.reason ?? ENGINE_STATUS_LABEL[candidate.status])
                return (
                  <RadioGroup.Item
                    key={candidate.id}
                    value={candidate.id}
                    className="worker-choice"
                    data-status={candidate.status}
                    disabled={disabled}
                  >
                    <span className="worker-choice-main">
                      <span className="worker-choice-label">{candidate.label}</span>
                    </span>
                    <span className="worker-choice-note">{note}</span>
                  </RadioGroup.Item>
                )
              })}
            </RadioGroup.Root>
            {readyEngines.length === 0 ? (
              <p className="worker-start-status" role="status">
                No Worker engine is ready on Maru Server.
              </p>
            ) : null}
          </div>

          <div className="worker-start-field">
            <label htmlFor={ids.folder} className="worker-start-label">
              Folder
            </label>
            <input
              id={ids.folder}
              type="text"
              className="worker-start-input"
              spellCheck={false}
              autoComplete="off"
              placeholder="Default folder (~)"
              value={folder}
              disabled={busy}
              onChange={(event) => setFolder(event.target.value)}
            />
          </div>

          {error ? (
            <p className="worker-start-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="worker-start-actions">
            <Dialog.Close asChild>
              <button type="button" className="text-button" disabled={busy}>
                Cancel
              </button>
            </Dialog.Close>
            <button
              type="submit"
              className="text-button"
              data-variant="primary"
              disabled={!canSubmit}
            >
              {busy ? 'Starting…' : 'Start Worker'}
            </button>
          </div>
        </form>
      )}
    </>
  )
}

export function StartWorkerDialog({
  agentId,
  agentName,
  open,
  onOpenChange,
}: {
  agentId: string
  agentName: string
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const container = usePortalContainer()
  const [busy, setBusy] = useState(false)

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="worker-start-dialog" aria-describedby={undefined}>
            {open ? (
              <StartWorkerForm
                agentId={agentId}
                agentName={agentName}
                busy={busy}
                onBusyChange={setBusy}
                onClose={() => onOpenChange(false)}
              />
            ) : null}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
