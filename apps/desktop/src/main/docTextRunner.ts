import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { DocTextError } from '../../../server/src/doc-text/errors.js'

export type DocTextReply = { ok: true; text: string } | { ok: false; reason: string | null }

export type DocTextWorker = {
  once(event: 'message', listener: (reply: DocTextReply) => void): unknown
  once(event: 'error', listener: (error: unknown) => void): unknown
  once(event: 'exit', listener: (code: number) => void): unknown
  postMessage(bytes: Uint8Array, transfer: ArrayBuffer[]): void
  terminate(): unknown
}

export function docTextInWorker(
  bytes: Uint8Array,
  spawn: () => DocTextWorker = () => new Worker(join(__dirname, 'docTextWorker.js')),
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = spawn()
    worker.once('message', (reply) => {
      void worker.terminate()
      if (reply.ok) resolve(reply.text)
      else if (reply.reason !== null) reject(new DocTextError(reply.reason))
      else reject(new Error('the text could not be read'))
    })
    worker.once('error', (error) => {
      void worker.terminate()
      reject(error instanceof Error ? error : new Error(String(error)))
    })
    worker.once('exit', (code) => {
      reject(new Error(`the text worker stopped with code ${String(code)}`))
    })
    const own = new Uint8Array(bytes)
    worker.postMessage(own, [own.buffer])
  })
}
