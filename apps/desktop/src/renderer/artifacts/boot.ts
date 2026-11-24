import { startCatalog } from './catalog'
import { getDocumentsApi, getDocumentsMemory, documentsAreFake } from './client'
import { openDocumentWhenReady, openArtifactsHomeWhenReady, setDocumentAlert } from './commands'
import { insertActiveDocumentText } from './editorView'
import type { DocumentStatusSeed, SeedDocument } from './memory'

type DocumentsAuditHook = {
  reset(): void
  seed(documents: SeedDocument[]): void
  openHome(): Promise<string>
  openDocument(id: string): Promise<string>
  show(status: DocumentStatusSeed): void
  warn(message: string): void
  typeLinks(text: string): void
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
    show(status) {
      memory.show(status)
    },
    warn(message) {
      setDocumentAlert(message)
    },
    typeLinks(text) {
      insertActiveDocumentText(text)
    },
  }
}
