import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  clampBrowserZoom,
  type BrowserDownloadEvent,
  type BrowserHistoryEntry,
} from '../../shared/browser'
import { displayHost, normalizeAddress } from '../../shared/browser-address'
import { rankSuggestions, type BrowserSuggestion } from '../../shared/browser-suggestions'
import { Icon } from '../assistant/icons'
import { Hint } from '../assistant/ui'
import { attachGuest, detachGuest, type BrowserGuestElement } from './guestRegistry'
import './BrowserView.css'

export type BrowserDownloadRow = Pick<
  BrowserDownloadEvent,
  'id' | 'fileName' | 'savePath' | 'receivedBytes' | 'totalBytes' | 'state'
>

export type BrowserViewProps = {
  /** Stable pane id; the guest registry keys the `<webview>` by this. */
  paneId: string
  /** Initial or externally driven URL. Empty shows a blank guest until the user navigates. */
  src?: string
  zoom?: number
  history?: readonly BrowserHistoryEntry[]
  /** Label for Open in Aside, e.g. "Open in Safari". */
  asideLabel?: string
  /** When true, the guest ignores pointer events (pane/separator drag). */
  pointerPassthrough?: boolean
  /** Pane focus: receives guest-relayed browser shortcuts (⌘L / zoom / …). */
  active?: boolean
  downloads?: readonly BrowserDownloadRow[]
  className?: string
  /** When true, chrome shows Dock back and hides Maximize (pop-out window). */
  poppedOut?: boolean
  onPopOut?: () => void
  onDockBack?: () => void
  onMaximize?: () => void
  onClose?: () => void
  onOpenInAside?: (url: string) => void
  onNewWindow?: (url: string) => void
  onVisit?: (url: string, title: string) => void
  onZoomChange?: (zoom: number) => void
  onDismissDownload?: (id: string) => void
  onShowDownload?: (path: string) => void
  onUrlChange?: (url: string) => void
  /** Called when the guest is attached so the host can read webContentsId. */
  onGuestReady?: (webContentsId: number | null) => void
}

type LoadState = 'idle' | 'loading' | 'failed' | 'crashed'

type NavEntry = { url: string; title: string }

type ElectronWebview = BrowserGuestElement

function suggestionLabel(row: BrowserSuggestion): { title: string; detail: string } {
  if (row.kind === 'history') {
    return { title: row.title || displayHost(row.url), detail: row.url }
  }
  if (row.kind === 'navigate') {
    return { title: `Go to ${row.label}`, detail: row.url }
  }
  return { title: `Search for ${row.query}`, detail: row.url }
}

function downloadProgress(row: BrowserDownloadRow): string {
  if (row.state === 'completed') return 'Done'
  if (row.state === 'cancelled') return 'Cancelled'
  if (row.state === 'interrupted') return 'Interrupted'
  if (row.totalBytes <= 0) return 'Downloading…'
  const pct = Math.min(100, Math.round((row.receivedBytes / row.totalBytes) * 100))
  return `${pct}%`
}

/**
 * Browser pane surface. The `<webview>` lives in the guest registry keyed by
 * `paneId` so tree moves remount React without reloading the page.
 */
export function BrowserView({
  paneId,
  src = '',
  zoom = 1,
  history = [],
  asideLabel = 'Open in browser',
  pointerPassthrough = false,
  active = false,
  downloads = [],
  className = '',
  poppedOut = false,
  onPopOut,
  onDockBack,
  onMaximize,
  onClose,
  onOpenInAside,
  onNewWindow,
  onVisit,
  onZoomChange,
  onDismissDownload,
  onShowDownload,
  onUrlChange,
  onGuestReady,
}: BrowserViewProps) {
  const webviewRef = useRef<ElectronWebview | null>(null)
  const mountRef = useRef<HTMLDivElement | null>(null)
  const addressRef = useRef<HTMLInputElement | null>(null)
  const loadStateRef = useRef<LoadState>('idle')
  const editingRef = useRef(false)
  const listId = useId()

  const [url, setUrl] = useState(src)
  const [title, setTitle] = useState('')
  const [editing, setEditing] = useState(!src)
  const [draft, setDraft] = useState(src)
  const [loadState, setLoadState] = useState<LoadState>(src ? 'loading' : 'idle')
  const [progress, setProgress] = useState(0)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)
  const [zoomFactor, setZoomFactor] = useState(() => clampBrowserZoom(zoom))
  const [zoomProp, setZoomProp] = useState(zoom)
  if (zoom !== zoomProp) {
    setZoomProp(zoom)
    setZoomFactor(clampBrowserZoom(zoom))
  }
  const [activeSuggestion, setActiveSuggestion] = useState(0)
  const [historyMenu, setHistoryMenu] = useState<{
    side: 'back' | 'forward'
    x: number
    y: number
    entries: NavEntry[]
  } | null>(null)
  const [localTrail, setLocalTrail] = useState<NavEntry[]>([])
  const [focused, setFocused] = useState(false)

  editingRef.current = editing
  loadStateRef.current = loadState

  const suggestions = editing ? rankSuggestions(draft, history) : []

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const guest = attachGuest(paneId, mount)
    webviewRef.current = guest
    try {
      onGuestReady?.(guest.getWebContentsId())
    } catch {
      onGuestReady?.(null)
    }
    // First attach for this pane: load the pane's URL if the guest is blank.
    if (src) {
      try {
        const current = guest.getURL()
        if (!current || current === 'about:blank') guest.loadURL(src)
      } catch {
        if (!guest.getAttribute('src')) guest.src = src
      }
    }
    return () => {
      detachGuest(paneId)
      if (webviewRef.current === guest) webviewRef.current = null
    }
    // Intentional: attach once per paneId; src changes go through navigate below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId])

  useEffect(() => {
    const guest = webviewRef.current
    if (!guest) return
    try {
      guest.setZoomFactor(zoomFactor)
    } catch {
      // Guest may not be attached yet.
    }
  }, [zoomFactor])

  const srcRef = useRef(src)
  useEffect(() => {
    if (src === srcRef.current) return
    srcRef.current = src
    if (src) navigateTo(src)
    // External src updates from the pane host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  useEffect(() => {
    const guest = webviewRef.current
    if (!guest) return

    const syncNav = () => {
      try {
        setCanBack(guest.canGoBack())
        setCanForward(guest.canGoForward())
      } catch {
        setCanBack(false)
        setCanForward(false)
      }
    }

    const onStart = () => {
      setLoadState('loading')
      setProgress(12)
    }
    const onStop = () => {
      setProgress(100)
      window.setTimeout(() => setProgress(0), 160)
      if (loadStateRef.current !== 'crashed') setLoadState('idle')
      syncNav()
    }
    const onFail = () => {
      setLoadState('failed')
      setProgress(0)
      syncNav()
    }
    const onCrash = () => {
      setLoadState('crashed')
      setProgress(0)
    }
    const onNavigate = () => {
      let next = ''
      let nextTitle = ''
      try {
        next = guest.getURL()
        nextTitle = guest.getTitle()
      } catch {
        return
      }
      if (!next || next === 'about:blank') return
      setUrl(next)
      setTitle(nextTitle)
      if (!editingRef.current) setDraft(displayHost(next))
      onUrlChange?.(next)
      onVisit?.(next, nextTitle)
      setLocalTrail((trail) => {
        if (trail.at(-1)?.url === next) {
          return trail.map((entry, i) =>
            i === trail.length - 1 ? { url: next, title: nextTitle || entry.title } : entry,
          )
        }
        return [...trail, { url: next, title: nextTitle }].slice(-40)
      })
      syncNav()
    }
    const onGuestNewWindow = (event: Event) => {
      const detail = event as Event & { url?: string }
      if (detail.url) onNewWindow?.(detail.url)
    }

    guest.addEventListener('did-start-loading', onStart)
    guest.addEventListener('did-stop-loading', onStop)
    guest.addEventListener('did-fail-load', onFail)
    guest.addEventListener('crashed', onCrash)
    guest.addEventListener('render-process-gone', onCrash)
    guest.addEventListener('did-navigate', onNavigate)
    guest.addEventListener('did-navigate-in-page', onNavigate)
    guest.addEventListener('page-title-updated', onNavigate)
    guest.addEventListener('new-window', onGuestNewWindow)
    syncNav()

    return () => {
      guest.removeEventListener('did-start-loading', onStart)
      guest.removeEventListener('did-stop-loading', onStop)
      guest.removeEventListener('did-fail-load', onFail)
      guest.removeEventListener('crashed', onCrash)
      guest.removeEventListener('render-process-gone', onCrash)
      guest.removeEventListener('did-navigate', onNavigate)
      guest.removeEventListener('did-navigate-in-page', onNavigate)
      guest.removeEventListener('page-title-updated', onNavigate)
      guest.removeEventListener('new-window', onGuestNewWindow)
    }
  }, [paneId, onNewWindow, onUrlChange, onVisit])

  useEffect(() => {
    if (!active) return
    const api = window.maru?.browser
    if (!api?.onAppShortcut) return
    // Browser chrome only; pane/palette chords are handled by useWorkspaceKeyboard /
    // AssistantPanel (#140).
    return api.onAppShortcut((shortcut) => {
      if (shortcut === 'address') {
        beginEdit()
        return
      }
      if (shortcut === 'reload') {
        webviewRef.current?.reload()
        return
      }
      if (shortcut === 'back') {
        webviewRef.current?.goBack()
        return
      }
      if (shortcut === 'forward') {
        webviewRef.current?.goForward()
        return
      }
      if (shortcut === 'zoom-in') {
        changeZoom(zoomFactor + 0.1)
        return
      }
      if (shortcut === 'zoom-out') {
        changeZoom(zoomFactor - 0.1)
        return
      }
      if (shortcut === 'zoom-reset') changeZoom(1)
    })
    // beginEdit / changeZoom close over latest state via refs below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, zoomFactor])

  function navigateTo(raw: string): void {
    const result = normalizeAddress(raw)
    if (result.kind === 'refuse') return
    const next = result.url
    setLoadState('loading')
    setProgress(18)
    setUrl(next)
    setDraft(displayHost(next))
    setEditing(false)
    setHistoryMenu(null)
    onUrlChange?.(next)
    const guest = webviewRef.current
    if (guest) {
      try {
        guest.loadURL(next)
      } catch {
        guest.src = next
      }
    }
  }

  function submitAddress(event?: FormEvent): void {
    event?.preventDefault()
    const chosen = suggestions[activeSuggestion]
    if (chosen && editing) {
      applySuggestion(chosen)
      return
    }
    navigateTo(draft)
  }

  function applySuggestion(row: BrowserSuggestion): void {
    navigateTo(row.url)
  }

  function beginEdit(): void {
    setEditing(true)
    setDraft(url || draft)
    setActiveSuggestion(0)
    requestAnimationFrame(() => addressRef.current?.select())
  }

  function cancelEdit(): void {
    setEditing(false)
    setDraft(url ? displayHost(url) : '')
    addressRef.current?.blur()
  }

  function onAddressKey(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelEdit()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveSuggestion((i) => Math.min(i + 1, Math.max(suggestions.length - 1, 0)))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveSuggestion((i) => Math.max(i - 1, 0))
      return
    }
    if (event.key === 'Enter') submitAddress()
  }

  function changeZoom(next: number): void {
    const clamped = clampBrowserZoom(next)
    setZoomFactor(clamped)
    onZoomChange?.(clamped)
  }

  function onChromeKey(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const mac = navigator.platform.toLowerCase().includes('mac')
    const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    if (!mod || event.altKey) return
    if (!mac && !event.shiftKey) {
      if (event.key.toLowerCase() === 'l') {
        event.preventDefault()
        beginEdit()
      }
      return
    }
    if (mac && event.shiftKey) return

    const key = event.key.toLowerCase()
    if (key === 'l') {
      event.preventDefault()
      beginEdit()
      return
    }
    if (key === 'r') {
      event.preventDefault()
      webviewRef.current?.reload()
      return
    }
    if (key === '[' || event.code === 'BracketLeft') {
      event.preventDefault()
      webviewRef.current?.goBack()
      return
    }
    if (key === ']' || event.code === 'BracketRight') {
      event.preventDefault()
      webviewRef.current?.goForward()
      return
    }
    if (key === '=' || key === '+') {
      event.preventDefault()
      changeZoom(zoomFactor + 0.1)
      return
    }
    if (key === '-') {
      event.preventDefault()
      changeZoom(zoomFactor - 0.1)
      return
    }
    if (key === '0') {
      event.preventDefault()
      changeZoom(1)
    }
  }

  function openHistoryMenu(
    side: 'back' | 'forward',
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void {
    event.preventDefault()
    const entries =
      side === 'back' ? [...localTrail].reverse().slice(1, 9) : [...localTrail].slice(-8)
    if (entries.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    setHistoryMenu({ side, x: rect.left, y: rect.bottom + 4, entries })
  }

  const showSuggestions = editing && suggestions.length > 0
  const activeDownload = downloads[0]
  const classes = ['browser-view', className].filter(Boolean).join(' ')

  return (
    // Pane chrome listens for browser shortcuts while focus is inside this surface.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- region hosts ⌘L/zoom keys
    <div
      className={classes}
      role="region"
      aria-label={title || url || 'Browser'}
      data-passthrough={pointerPassthrough ? 'true' : 'false'}
      data-focused={focused ? 'true' : 'false'}
      tabIndex={-1}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false)
      }}
      onKeyDown={onChromeKey}
    >
      <div className="browser-view-header">
        <div className="browser-view-nav">
          <Hint label="Back">
            <button
              type="button"
              className="icon-button"
              data-size="sm"
              aria-label="Back"
              disabled={!canBack}
              onClick={() => webviewRef.current?.goBack()}
              onContextMenu={(event) => openHistoryMenu('back', event)}
            >
              <Icon name="chevronLeft" size={16} />
            </button>
          </Hint>
          <Hint label="Forward">
            <button
              type="button"
              className="icon-button"
              data-size="sm"
              aria-label="Forward"
              disabled={!canForward}
              onClick={() => webviewRef.current?.goForward()}
              onContextMenu={(event) => openHistoryMenu('forward', event)}
            >
              <Icon name="chevronRight" size={16} />
            </button>
          </Hint>
          <Hint label={loadState === 'loading' ? 'Stop' : 'Reload'}>
            <button
              type="button"
              className="icon-button"
              data-size="sm"
              aria-label={loadState === 'loading' ? 'Stop' : 'Reload'}
              onClick={() => {
                if (loadState === 'loading') webviewRef.current?.stop()
                else webviewRef.current?.reload()
              }}
            >
              <Icon name={loadState === 'loading' ? 'stop' : 'retry'} size={16} />
            </button>
          </Hint>
        </div>

        <form className="browser-view-address-wrap" onSubmit={submitAddress}>
          <input
            ref={addressRef}
            className="browser-view-address"
            role="combobox"
            data-editing={editing ? 'true' : 'false'}
            value={editing ? draft : displayHost(url) || draft}
            aria-label="Address"
            aria-autocomplete="list"
            aria-controls={showSuggestions ? listId : undefined}
            aria-expanded={showSuggestions}
            aria-activedescendant={
              showSuggestions ? `${listId}-${suggestions[activeSuggestion]?.id ?? ''}` : undefined
            }
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            onFocus={beginEdit}
            onChange={(event) => {
              setEditing(true)
              setDraft(event.target.value)
              setActiveSuggestion(0)
            }}
            onKeyDown={onAddressKey}
          />
          {showSuggestions && (
            <ul className="browser-view-suggestions" id={listId} role="listbox">
              {suggestions.map((row, index) => {
                const label = suggestionLabel(row)
                return (
                  <li key={row.id} role="presentation">
                    <button
                      type="button"
                      id={`${listId}-${row.id}`}
                      className="browser-view-suggestion"
                      role="option"
                      aria-selected={index === activeSuggestion}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => applySuggestion(row)}
                    >
                      <span className="browser-view-suggestion-title">{label.title}</span>
                      <span className="browser-view-suggestion-detail">{label.detail}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </form>

        <div className="browser-view-actions">
          <Hint label={asideLabel}>
            <button
              type="button"
              className="icon-button"
              data-size="sm"
              aria-label={asideLabel}
              disabled={!url}
              onClick={() => url && onOpenInAside?.(url)}
            >
              <Icon name="share" size={16} />
            </button>
          </Hint>
          {poppedOut ? (
            onDockBack ? (
              <Hint label="Dock back">
                <button
                  type="button"
                  className="icon-button"
                  data-size="sm"
                  aria-label="Dock back"
                  onClick={onDockBack}
                >
                  <Icon name="panelRight" size={16} />
                </button>
              </Hint>
            ) : null
          ) : onPopOut ? (
            <Hint label="Pop out">
              <button
                type="button"
                className="icon-button"
                data-size="sm"
                aria-label="Pop out"
                onClick={onPopOut}
              >
                <Icon name="panelRight" size={16} />
              </button>
            </Hint>
          ) : null}
          {!poppedOut && onMaximize ? (
            <Hint label="Maximize">
              <button
                type="button"
                className="icon-button"
                data-size="sm"
                aria-label="Maximize"
                onClick={onMaximize}
              >
                <Icon name="sidebar" size={16} />
              </button>
            </Hint>
          ) : null}
          {onClose && (
            <Hint label="Close">
              <button
                type="button"
                className="icon-button"
                data-size="sm"
                aria-label="Close"
                onClick={onClose}
              >
                <Icon name="close" size={16} />
              </button>
            </Hint>
          )}
        </div>

        {progress > 0 && loadState === 'loading' && (
          <div
            className="browser-view-progress"
            style={{ ['--browser-progress' as string]: `${progress}%` }}
          >
            <span />
          </div>
        )}
      </div>

      {activeDownload && (
        <div className="browser-view-download">
          <Icon name="download" size={14} />
          <span className="browser-view-download-name">{activeDownload.fileName}</span>
          <span className="browser-view-download-meta">{downloadProgress(activeDownload)}</span>
          <div className="browser-view-download-actions">
            {activeDownload.state === 'completed' && (
              <button
                type="button"
                className="icon-button"
                data-size="sm"
                aria-label="Show in folder"
                onClick={() => onShowDownload?.(activeDownload.savePath)}
              >
                <Icon name="file" size={14} />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              data-size="sm"
              aria-label="Dismiss download"
              onClick={() => onDismissDownload?.(activeDownload.id)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="browser-view-body">
        {/* Guest is attached from the registry; partition forced in main. */}
        <div ref={mountRef} className="browser-view-guest-slot" />

        {loadState === 'failed' && (
          <div className="browser-view-state">
            <p>Could not load this page.</p>
            {url ? <p className="browser-view-state-url">{url}</p> : null}
            <button type="button" onClick={() => navigateTo(url || draft)}>
              Retry
            </button>
          </div>
        )}

        {loadState === 'crashed' && (
          <div className="browser-view-state">
            <p>This page stopped.</p>
            <button
              type="button"
              onClick={() => {
                setLoadState('loading')
                webviewRef.current?.reload()
              }}
            >
              Reload
            </button>
          </div>
        )}
      </div>

      {historyMenu && (
        <ul
          className="browser-view-history-menu"
          style={{ left: historyMenu.x, top: historyMenu.y }}
          role="menu"
        >
          {historyMenu.entries.map((entry) => (
            <li key={`${historyMenu.side}:${entry.url}`} role="none">
              <button type="button" role="menuitem" onClick={() => navigateTo(entry.url)}>
                {entry.title || entry.url}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
