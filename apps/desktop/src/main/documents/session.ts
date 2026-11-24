import type { OutgoingFile } from '../../shared/assistant'
import type { MaruServerService } from '../server/service'
import type { ServerMediaUpload } from '../server/media'
import { createDocumentsSync, type DocumentsSync } from './sync'

export type AttachDocumentsDeps = {
  root: string
  server: MaruServerService
  upload: (file: OutgoingFile) => Promise<ServerMediaUpload>
}

/**
 * Follow the server connection. A connected view syncs; every other view stops pushes
 * until the next hello, so an offline edit cannot reach the server ahead of document.sync.
 */
export function attachDocuments(deps: AttachDocumentsDeps): DocumentsSync {
  const sync = createDocumentsSync({
    root: deps.root,
    call: (method, params) => deps.server.call(method, params),
    upload: async (file) => {
      const result = await deps.upload(file)
      if (!result.ok) throw new Error(result.error)
    },
  })
  const follow = (): void => {
    const status = deps.server.view().status
    if (status.kind === 'connected') sync.online(deps.server.hello()?.dataId)
    else sync.offline()
  }
  deps.server.onView(follow)
  deps.server.onEvent((frame) => sync.event(frame))
  follow()
  return sync
}
