import { useEffect, useRef, useState } from 'react'
import { artifactMediaId, artifactSourceUrl, artifactUrl } from '../../shared/artifacts'
import { serverMediaRef } from '../../shared/local-files'
import { Icon } from '../assistant/icons'
import { Hint } from '../assistant/ui'
import './ArtifactControls.css'

export type ArtifactControlsProps = {
  url: string
  title: string
  onNavigate: (url: string) => void
}

type Mode = 'preview' | 'source'

const COPIED_MS = 1600
const NAME_MAX = 80

function modeOf(url: string): Mode {
  try {
    return new URL(url).pathname === '/source' ? 'source' : 'preview'
  } catch {
    return 'preview'
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function artifactSaveName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\0]/g, '')
    .trim()
    .slice(0, NAME_MAX)
  return `${cleaned || 'page'}.html`
}

/**
 * The app's permission handler denies the renderer's clipboard, so the main-process bridge is the
 * path that keeps Copy working; the web API is tried first for platforms that allow it.
 */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const bridge = window.maru?.clipboard
    if (!bridge) throw new Error('The clipboard is not available.')
    await bridge.writeText(text)
  }
}

export function ArtifactControls({ url, title, onNavigate }: ArtifactControlsProps) {
  const mediaIdOfUrl = artifactMediaId(url)
  const mode = modeOf(url)
  const [status, setStatus] = useState<{ kind: 'copied' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  if (!mediaIdOfUrl) return null
  const mediaId = mediaIdOfUrl

  function switchTo(next: Mode): void {
    if (next === mode) return
    setStatus(null)
    onNavigate(next === 'source' ? artifactSourceUrl(mediaId) : artifactUrl(mediaId))
  }

  async function copy(): Promise<void> {
    if (busy) return
    setBusy(true)
    setStatus(null)
    try {
      const result = await window.maru?.artifacts.readText(mediaId)
      if (!result) throw new Error('The app is not available.')
      if (!result.ok) throw new Error(result.error)
      await copyText(result.text)
      setStatus({ kind: 'copied', text: 'Copied' })
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setStatus(null), COPIED_MS)
    } catch (error) {
      setStatus({ kind: 'error', text: errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  async function save(): Promise<void> {
    if (busy) return
    setBusy(true)
    setStatus(null)
    try {
      const result = await window.maru?.localFiles?.save(
        serverMediaRef(mediaId),
        artifactSaveName(title),
      )
      if (result && !result.ok) setStatus({ kind: 'error', text: result.error })
    } catch (error) {
      setStatus({ kind: 'error', text: errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="artifact-controls">
      {status && (
        <span
          className="artifact-controls-note"
          data-kind={status.kind}
          title={status.kind === 'error' ? status.text : undefined}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          {status.text}
        </span>
      )}
      <div className="artifact-controls-switch" role="group" aria-label="Artifact view">
        <Hint label="Preview">
          <button
            type="button"
            className="icon-button"
            data-size="sm"
            aria-label="Preview"
            aria-pressed={mode === 'preview'}
            onClick={() => switchTo('preview')}
          >
            <Icon name="eye" size={16} />
          </button>
        </Hint>
        <Hint label="Source">
          <button
            type="button"
            className="icon-button"
            data-size="sm"
            aria-label="Source"
            aria-pressed={mode === 'source'}
            onClick={() => switchTo('source')}
          >
            <Icon name="fileCode" size={16} />
          </button>
        </Hint>
      </div>
      <Hint label={status?.kind === 'copied' ? 'Copied' : 'Copy source'}>
        <button
          type="button"
          className="icon-button"
          data-size="sm"
          aria-label="Copy source"
          disabled={busy}
          onClick={() => void copy()}
        >
          <Icon name={status?.kind === 'copied' ? 'check' : 'copy'} size={16} />
        </button>
      </Hint>
      <Hint label="Save…">
        <button
          type="button"
          className="icon-button"
          data-size="sm"
          aria-label="Save…"
          disabled={busy}
          onClick={() => void save()}
        >
          <Icon name="download" size={16} />
        </button>
      </Hint>
    </div>
  )
}
