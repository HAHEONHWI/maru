import { startCatalog } from './catalog'
import { getDocumentsApi, getDocumentsMemory, documentsAreFake } from './client'
import { openDocumentWhenReady, openArtifactsHomeWhenReady } from './commands'
import type { SeedDocument } from './memory'

type DocumentsAuditHook = {
  reset(): void
  seed(documents: SeedDocument[]): void
  openHome(): Promise<string>
  openDocument(id: string): Promise<string>
}

declare global {
  interface Window {
    __maruDocuments?: DocumentsAuditHook
  }
}

let started = false

export function bootDocuments(): void {
  if (started || typeof window === 'undefined') return
  started = true
  startCatalog(getDocumentsApi())
  if (!documentsAreFake()) return
  const memory = getDocumentsMemory()
  window.__maruDocuments = {
    reset() {
      memory.reset()
    },
    seed(documents) {
      memory.seed(documents)
    },
    openHome() {
      return openArtifactsHomeWhenReady()
    },
    openDocument(id) {
      return openDocumentWhenReady(id)
    },
  }
}
