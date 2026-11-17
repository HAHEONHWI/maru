import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DownloadItem, Event, Session, WebContents, WebPreferences } from 'electron'
import {
  BROWSER_CHANNELS,
  BROWSER_PARTITION,
  isHttpUrl,
  type BrowserDownloadEvent,
  type BrowserDownloadState,
} from '../../shared/browser'
import { isBrowserPermissionAllowed } from './permissions'
import { matchBrowserAppShortcut } from './shortcuts'
import {
  applyChromeClientHintHeaders,
  chromeCompatPreloadSource,
  chromeUserAgent,
} from './user-agent'

export type BrowserPartitionDeps = {
  session: Pick<typeof import('electron').session, 'fromPartition'>
  app: {
    getPath(name: 'downloads' | 'userData'): string
  }
  platform?: NodeJS.Platform
  arch?: NodeJS.Architecture
  chromeVersion: string
  /** Absolute path for the generated Chrome-compat preload. Defaults under userData. */
  chromeCompatPreloadPath?: string
  sendToHost: (host: WebContents, channel: string, payload: unknown) => void
}

export type BrowserPartitionController = {
  session: Session
  chromeCompatPreloadPath: string
  onWebContentsCreated: (event: Event, contents: WebContents) => void
  dispose: () => void
}

/**
 * Configure `persist:maru-browser` before any guest loads: Chrome UA + matching
 * Sec-CH-UA headers, a trusted Chrome-compat preload (userAgentData / webdriver /
 * window.chrome), permissions, downloads, will-attach-webview hardening, crash +
 * shortcut relay.
 */
export function configureBrowserPartition(deps: BrowserPartitionDeps): BrowserPartitionController {
  const platform = deps.platform ?? process.platform
  const arch = deps.arch ?? process.arch
  const partition = deps.session.fromPartition(BROWSER_PARTITION)
  const userAgent = chromeUserAgent(deps.chromeVersion, platform)
  partition.setUserAgent(userAgent)

  const chromeCompatPreloadPath =
    deps.chromeCompatPreloadPath ??
    join(deps.app.getPath('userData'), 'maru-browser-chrome-compat-preload.js')
  writeFileSync(
    chromeCompatPreloadPath,
    chromeCompatPreloadSource(deps.chromeVersion, platform, arch),
    'utf8',
  )

  partition.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({
      requestHeaders: applyChromeClientHintHeaders(
        details.requestHeaders,
        deps.chromeVersion,
        platform,
        arch,
      ),
    })
  })

  partition.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(isBrowserPermissionAllowed(permission))
  })
  partition.setPermissionCheckHandler((_contents, permission) =>
    isBrowserPermissionAllowed(permission),
  )

  const onWillDownload = (_event: Event, item: DownloadItem, webContents: WebContents): void => {
    const fileName = item.getFilename()
    const savePath = uniqueDownloadPath(deps.app.getPath('downloads'), fileName)
    item.setSavePath(savePath)
    const id = `dl-${webContents.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    const emit = (state: BrowserDownloadState): void => {
      const payload: BrowserDownloadEvent = {
        id,
        guestWebContentsId: webContents.id,
        fileName,
        savePath: item.getSavePath() || savePath,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        state,
      }
      const host = webContents.hostWebContents
      if (host && !host.isDestroyed()) {
        deps.sendToHost(host, BROWSER_CHANNELS.download, payload)
      }
    }

    emit('progressing')
    item.on('updated', (_e, state) => {
      if (state === 'progressing') emit('progressing')
      else if (state === 'interrupted') emit('interrupted')
    })
    item.once('done', (_e, state) => {
      if (state === 'completed') emit('completed')
      else if (state === 'cancelled') emit('cancelled')
      else emit('interrupted')
    })
  }

  partition.on('will-download', onWillDownload)

  const attached = new WeakSet<WebContents>()

  const onWebContentsCreated = (_event: Event, contents: WebContents): void => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      hardenWillAttach(event, webPreferences, params, chromeCompatPreloadPath)
    })

    if (contents.getType() !== 'webview') return
    if (attached.has(contents)) return
    attached.add(contents)
    wireGuest(contents, deps, platform)
  }

  return {
    session: partition,
    chromeCompatPreloadPath,
    onWebContentsCreated,
    dispose: () => {
      partition.removeListener('will-download', onWillDownload)
      partition.webRequest.onBeforeSendHeaders(null)
    },
  }
}

export function hardenWillAttach(
  _event: Event,
  webPreferences: WebPreferences,
  params: Record<string, unknown>,
  chromeCompatPreloadPath?: string,
): void {
  params['partition'] = BROWSER_PARTITION
  // Strip any renderer-supplied preload, then install Maru's trusted Chrome-compat
  // script when configured. Node stays off; contextIsolation stays on.
  delete (webPreferences as { preloadURL?: string }).preloadURL
  if (chromeCompatPreloadPath) {
    webPreferences.preload = chromeCompatPreloadPath
  } else {
    delete webPreferences.preload
  }
  webPreferences.nodeIntegration = false
  webPreferences.sandbox = true
  webPreferences.contextIsolation = true
}

export function wireGuest(
  guest: WebContents,
  deps: Pick<BrowserPartitionDeps, 'sendToHost'>,
  platform: NodeJS.Platform,
): void {
  guest.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) {
      const host = guest.hostWebContents
      if (host && !host.isDestroyed()) {
        deps.sendToHost(host, BROWSER_CHANNELS.openUrl, {
          url,
          guestWebContentsId: guest.id,
        })
      }
    }
    return { action: 'deny' }
  })

  guest.on('render-process-gone', () => {
    const host = guest.hostWebContents
    if (host && !host.isDestroyed()) {
      deps.sendToHost(host, BROWSER_CHANNELS.guestCrashed, {
        guestWebContentsId: guest.id,
      })
    }
  })

  guest.on('before-input-event', (event, input) => {
    const shortcut = matchBrowserAppShortcut(
      {
        type: input.type,
        key: input.key,
        code: input.code,
        control: input.control,
        shift: input.shift,
        alt: input.alt,
        meta: input.meta,
      },
      platform,
    )
    if (!shortcut) return
    event.preventDefault()
    const host = guest.hostWebContents
    if (host && !host.isDestroyed()) {
      deps.sendToHost(host, BROWSER_CHANNELS.appShortcut, shortcut)
    }
  })
}

/** Save under Downloads using the suggested file name. */
export function uniqueDownloadPath(dir: string, fileName: string): string {
  const safe = fileName.replace(/[/\\]/g, '_') || 'download'
  return join(dir, safe)
}
