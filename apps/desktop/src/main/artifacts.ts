import { readFile } from 'node:fs/promises'
import type { Event, Session, WebContents } from 'electron'
import {
  ARTIFACT_PARTITION,
  ARTIFACT_SCHEME,
  artifactContentSecurityPolicy,
  artifactMediaId,
  artifactRequestAllowed,
  isArtifactUrl,
} from '../shared/artifacts'
import { artifactSourcePage } from './artifactSource'
import { BROWSER_CHANNELS, isHttpUrl } from '../shared/browser'

export type ArtifactDeps = {
  session: Pick<typeof import('electron').session, 'fromPartition'>
  /** The local file that holds a media id's bytes, or null when it cannot be fetched. */
  resolve(mediaId: string): Promise<string | null>
  sendToHost(host: WebContents, channel: string, payload: unknown): void
  read?: (path: string) => Promise<Uint8Array>
}

export type ArtifactController = {
  session: Session
  onWebContentsCreated(event: Event, contents: WebContents): void
  dispose(): void
}

/** Call before the app is ready: a scheme is standard and secure only if it is declared then. */
export function registerArtifactScheme(protocol: {
  registerSchemesAsPrivileged(schemes: Electron.CustomScheme[]): void
}): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ARTIFACT_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ])
}

/** The source page is fixed markup with one inline style sheet: no script and no request may run in it. */
const ARTIFACT_SOURCE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"

export async function artifactResponse(
  url: string,
  deps: Pick<ArtifactDeps, 'resolve' | 'read'>,
): Promise<Response> {
  const id = artifactMediaId(url)
  const pathname = new URL(url).pathname
  if (!id || (pathname !== '/' && pathname !== '/source')) {
    return new Response('Not found', { status: 404 })
  }
  const path = await deps.resolve(id)
  if (!path) return new Response('This page could not be loaded.', { status: 404 })
  const bytes = new Uint8Array(await (deps.read ?? readFile)(path))
  const source = pathname === '/source'
  const body = source ? artifactSourcePage(new TextDecoder().decode(bytes)) : bytes
  return new Response(body, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': source ? ARTIFACT_SOURCE_CSP : artifactContentSecurityPolicy(),
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  })
}

/**
 * The session artifact pages run in: it serves a page from the media cache, refuses every request outside the
 * listed hosts, grants no permission, and hands a link to a web page over to a browser pane.
 */
export function configureArtifacts(deps: ArtifactDeps): ArtifactController {
  const session = deps.session.fromPartition(ARTIFACT_PARTITION)
  session.protocol.handle(ARTIFACT_SCHEME, (request) => artifactResponse(request.url, deps))
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !artifactRequestAllowed(details.url) })
  })
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)

  const wired = new WeakSet<WebContents>()
  const onWebContentsCreated = (_event: Event, contents: WebContents): void => {
    if (contents.getType() !== 'webview' || contents.session !== session || wired.has(contents))
      return
    wired.add(contents)
    // A page that sets no background expects the web's canvas, not the app's surface showing through.
    contents.on('dom-ready', () => {
      void contents.insertCSS('html { background-color: Canvas; }', { cssOrigin: 'user' })
    })
    contents.on('will-navigate', (event, url) => {
      if (isArtifactUrl(url)) return
      event.preventDefault()
      const host = contents.hostWebContents
      if (isHttpUrl(url) && host && !host.isDestroyed()) {
        deps.sendToHost(host, BROWSER_CHANNELS.openUrl, { url, guestWebContentsId: contents.id })
      }
    })
  }

  return {
    session,
    onWebContentsCreated,
    dispose: () => {
      session.webRequest.onBeforeRequest(null)
      session.protocol.unhandle(ARTIFACT_SCHEME)
    },
  }
}
