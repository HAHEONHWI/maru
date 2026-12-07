import { useState } from 'react'
import { snapshotChoices, type ServerDevicesSnapshot } from '../../shared/server-devices'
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
import { useT } from '../i18n'

const SOURCES: { id: ImportSourceId; label: string }[] = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'grok-bot', label: 'Grok Bot' },
]

type BotOption = { id: string; name: string }

export function ImportSettings({
  api,
  bots,
  devices,
  platform,
}: {
  api: ImportApi
  bots: readonly BotOption[]
  devices: ServerDevicesSnapshot
  platform: string
}) {
  const t = useT()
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

  if (devices.state === 'loading')
    return <p className="settings-lede">{t('system.import.loadingDevices')}</p>
  if (devices.state === 'failed') {
    return (
      <p className="import-alert" role="alert">
        {devices.error}
      </p>
    )
  }
  if (devices.state !== 'ready') {
    return <p className="settings-lede">{t('system.import.reconnect')}</p>
  }

  const places = importPlaces(snapshotChoices(devices), platform).map((place) =>
    place.id === IMPORT_COMPUTER ? { ...place, label: t('system.thisComputer') } : place,
  )
  const selectedPlace = places.some((place) => place.id === placeId)
    ? placeId
    : (places[0]?.id ?? '')
  const needsBot = importNeedsBot(source)
  const blocked = running || places.length === 0 || (needsBot && bot === '')
  const botTitle = needsBot && bot === '' ? t('system.import.chooseBot') : undefined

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
      setSkillNote(t('system.import.saved', { name: importPathLabel(result.path) }))
    })
  }

  return (
    <div className="import-settings">
      <p className="settings-lede">{t('system.import.lede')}</p>
      <Group title={t('system.import.source')}>
        <Row label={t('system.import.source')} description={t('system.import.sourceDescription')}>
          <select
            aria-label={t('system.import.source')}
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
          <Row label={t('system.import.bot')} description={t('system.import.botDescription')}>
            <select
              aria-label={t('system.import.bot')}
              className="text-input import-field"
              value={bot}
              disabled={running}
              onChange={(event) => setBot(event.target.value)}
            >
              <option value="">{t('system.import.chooseBot')}</option>
              {bots.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Row>
        )}
        <Row label={t('system.import.place')} description={t('system.import.placeDescription')}>
          <select
            aria-label={t('system.import.place')}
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
              label={t('system.import.dataFolder')}
              description={t('system.import.dataFolderDescription')}
            >
              <button
                type="button"
                className="text-button import-pick"
                disabled={running}
                onClick={() => pick('data')}
              >
                {dataPath === null ? t('system.import.chooseFolder') : importPathLabel(dataPath)}
              </button>
            </Row>
            <Row
              label={t('system.import.exportFolder')}
              description={t('system.import.exportFolderDescription')}
            >
              <button
                type="button"
                className="text-button import-pick"
                disabled={running}
                onClick={() => pick('export')}
              >
                {exportPath === null
                  ? t('system.import.chooseFolder')
                  : importPathLabel(exportPath)}
              </button>
            </Row>
            <Row
              label={t('system.import.bundle')}
              description={t('system.import.bundleDescription')}
            >
              <button
                type="button"
                className="text-button import-pick"
                aria-label={t('system.import.bundleZip')}
                disabled={running}
                onClick={() => pick('bundle')}
              >
                {bundlePath === null ? t('system.import.chooseZip') : importPathLabel(bundlePath)}
              </button>
            </Row>
          </>
        )}
      </Group>
      {source === 'grok-bot' && (
        <Group title={t('system.import.exportSkill')}>
          <Row
            label={t('system.import.exportSkill')}
            description={t('system.import.exportSkillDescription')}
          >
            <button
              type="button"
              className="text-button import-skill"
              disabled={running}
              onClick={saveSkill}
            >
              {t('system.import.saveSkill')}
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
          {t('system.move.check')}
        </button>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={blocked}
          title={botTitle}
          onClick={() => submit(false)}
        >
          {t('system.import.import')}
        </button>
      </div>
      {progress !== null && (
        <p className="import-status" role="status">
          {progress}
        </p>
      )}
      {conflict && (
        <p className="import-alert" role="alert">
          {t('system.import.conflict')}
        </p>
      )}
      {error !== null && (
        <p className="import-alert" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="import-done" role="status">
          {t('system.import.imported')}
        </p>
      )}
      {report !== null && (
        <section aria-label={t('system.import.report')} className="import-report">
          <Markdown text={report} />
        </section>
      )}
    </div>
  )
}
