import { useState } from 'react'
import type { ServerDevicesSnapshot } from '../../shared/server-devices'
import {
  IMPORT_COMPUTER,
  importNeedsBot,
  importPathLabel,
  importPlaces,
  type ImportApi,
  type ImportSourceId,
} from '../../shared/import'
import { Markdown } from './Markdown'
import { Group, Row } from './ui'
import './import-settings.css'

const SOURCES: { id: ImportSourceId; label: string }[] = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'grok-bot', label: 'Grok Bot' },
]

const CONFLICT = 'An import is already running'

type BotOption = { id: string; name: string }

export function ImportSettings({
  api,
  bots,
  devices,
}: {
  api: ImportApi
  bots: readonly BotOption[]
  devices: ServerDevicesSnapshot
}) {
  const [source, setSource] = useState<ImportSourceId>('claude-code')
  const [bot, setBot] = useState('')
  const [placeId, setPlaceId] = useState('')
  const [dataPath, setDataPath] = useState<string | null>(null)
  const [exportPath, setExportPath] = useState<string | null>(null)
  const [bundlePath, setBundlePath] = useState<string | null>(null)
  const [report, setReport] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [running, setRunning] = useState(false)
  const [skillNote, setSkillNote] = useState<string | null>(null)

  if (devices.state === 'loading') return <p className="settings-lede">Loading devices…</p>
  if (devices.state === 'failed') {
    return (
      <p className="import-alert" role="alert">
        {devices.error}
      </p>
    )
  }
  if (devices.state !== 'ready') {
    return <p className="settings-lede">Reconnect to the server to import.</p>
  }

  const places = importPlaces(devices.devices)
  const selectedPlace = places.some((place) => place.id === placeId)
    ? placeId
    : (places[0]?.id ?? '')
  const needsBot = importNeedsBot(source)
  const blocked = running || places.length === 0 || (needsBot && bot === '')
  const botTitle = needsBot && bot === '' ? 'Choose a bot' : undefined

  const submit = (dryRun: boolean): void => {
    const place = places.find((item) => item.id === selectedPlace)
    if (place === undefined || blocked) return
    setRunning(true)
    setDone(false)
    setConflict(false)
    setError(null)
    setProgress(null)
    void api
      .run(
        {
          source,
          place:
            place.id === IMPORT_COMPUTER ? { kind: 'computer' } : { kind: 'device', id: place.id },
          bot: needsBot && bot !== '' ? bot : null,
          exportPath: source === 'grok-bot' ? exportPath : null,
          bundlePath: source === 'grok-bot' ? bundlePath : null,
          dataPath: source === 'grok-bot' ? dataPath : null,
          dryRun,
        },
        setProgress,
      )
      .then((result) => {
        setRunning(false)
        setProgress(null)
        if (!result.ok) {
          if ('conflict' in result) setConflict(true)
          else setError(result.error)
          return
        }
        setReport(result.report)
        setDone(result.done)
      })
  }

  const pick = (which: 'data' | 'export' | 'bundle'): void => {
    setError(null)
    const chosen = which === 'bundle' ? api.pickBundle() : api.pickFolder()
    void chosen.then((result) => {
      if (!result.ok) {
        if (!('cancelled' in result)) setError(result.error)
        return
      }
      if (which === 'data') setDataPath(result.path)
      else if (which === 'export') setExportPath(result.path)
      else setBundlePath(result.path)
    })
  }

  const saveSkill = (): void => {
    setError(null)
    setSkillNote(null)
    void api.saveSkill().then((result) => {
      if (!result.ok) {
        if (!('cancelled' in result)) setError(result.error)
        return
      }
      setSkillNote(`Saved ${importPathLabel(result.path)}`)
    })
  }

  return (
    <div className="import-settings">
      <p className="settings-lede">
        Bring sessions and notes in from Claude Code, Codex, or Grok Bot. Check plans the import.
        Import writes it.
      </p>
      <Group title="Source">
        <Row label="Source" description="Which tool the files came from.">
          <select
            aria-label="Source"
            className="text-input import-field"
            value={source}
            disabled={running}
            onChange={(event) => {
              const next = event.target.value
              if (next === 'claude-code' || next === 'codex' || next === 'grok-bot') setSource(next)
            }}
          >
            {SOURCES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </Row>
        {needsBot && (
          <Row label="Bot" description="Workers from these sessions belong to this bot.">
            <select
              aria-label="Bot"
              className="text-input import-field"
              value={bot}
              disabled={running}
              onChange={(event) => setBot(event.target.value)}
            >
              <option value="">Choose a bot</option>
              {bots.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Row>
        )}
        <Row label="Place" description="A device Maru Server can read, or this computer.">
          <select
            aria-label="Place"
            className="text-input import-field"
            value={selectedPlace}
            disabled={running || places.length === 0}
            onChange={(event) => setPlaceId(event.target.value)}
          >
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.label}
              </option>
            ))}
          </select>
        </Row>
        {source === 'grok-bot' && (
          <>
            <Row
              label="Data folder"
              description="Optional. Leave empty to use the Grok Bot folder."
            >
              <button
                type="button"
                className="text-button import-pick"
                disabled={running}
                onClick={() => pick('data')}
              >
                {dataPath === null ? 'Choose a folder' : importPathLabel(dataPath)}
              </button>
            </Row>
            <Row label="Export folder" description="Optional folder of grok-bot-export files.">
              <button
                type="button"
                className="text-button import-pick"
                disabled={running}
                onClick={() => pick('export')}
              >
                {exportPath === null ? 'Choose a folder' : importPathLabel(exportPath)}
              </button>
            </Row>
            <Row label="Bundle" description="A zip written by the export skill.">
              <button
                type="button"
                className="text-button import-pick"
                aria-label="Bundle zip"
                disabled={running}
                onClick={() => pick('bundle')}
              >
                {bundlePath === null ? 'Choose a zip' : importPathLabel(bundlePath)}
              </button>
            </Row>
          </>
        )}
      </Group>
      {source === 'grok-bot' && (
        <Group title="Export skill">
          <Row label="Export skill" description='In Grok Bot, ask "Export my bots for Maru".'>
            <button
              type="button"
              className="text-button import-skill"
              disabled={running}
              onClick={saveSkill}
            >
              Save the export skill
            </button>
          </Row>
          {skillNote !== null && (
            <p className="settings-card-note import-status" role="status">
              {skillNote}
            </p>
          )}
        </Group>
      )}
      <div className="import-actions">
        <button
          type="button"
          className="text-button"
          disabled={blocked}
          title={botTitle}
          onClick={() => submit(true)}
        >
          Check
        </button>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={blocked}
          title={botTitle}
          onClick={() => submit(false)}
        >
          Import
        </button>
      </div>
      {progress !== null && (
        <p className="import-status" role="status">
          {progress}
        </p>
      )}
      {conflict && (
        <p className="import-alert" role="alert">
          {CONFLICT}
        </p>
      )}
      {error !== null && (
        <p className="import-alert" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="import-done" role="status">
          Imported.
        </p>
      )}
      {report !== null && (
        <section aria-label="Report" className="import-report">
          <Markdown text={report} />
        </section>
      )}
    </div>
  )
}
