import { parentPort } from 'node:worker_threads'
import { DocTextError, documentText } from '../../../server/src/doc-text/index.js'
import type { DocTextReply } from './docTextRunner'

export function docTextReply(bytes: Uint8Array): DocTextReply {
  try {
    return { ok: true, text: documentText(bytes).text }
  } catch (error) {
    return { ok: false, reason: error instanceof DocTextError ? error.message : null }
  }
}

parentPort?.once('message', (bytes: Uint8Array) => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  parentPort?.postMessage(docTextReply(bytes))
})
