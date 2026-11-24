import { describe, expect, it } from 'vitest'
import type { AttachmentInfo, Message } from '../../shared/assistant'
import { artifactUrl } from '../../shared/artifacts'
import { serverMediaRef } from '../../shared/local-files'
import { artifactVersionsOf } from './artifactVersions'

function page(name = 'page.html'): AttachmentInfo {
  return { name, mimeType: 'text/html', size: 100 }
}

function message(id: string, senderId: string, attachments: AttachmentInfo[]): Message {
  return {
    id,
    role: 'assistant',
    text: '',
    timestamp: 0,
    attachments,
    error: false,
    tool: null,
    senderId,
  }
}

function pageMessage(id: string, senderId: string, mediaId: string, name = 'page.html'): Message {
  return message(id, senderId, [{ ...page(name), ref: serverMediaRef(mediaId) }])
}

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)

describe('artifactVersionsOf', () => {
  it('numbers three page.html files from one bot 1 of 3, 2 of 3, 3 of 3', () => {
    const versions = artifactVersionsOf([
      pageMessage('m1', 'bot-1', A),
      pageMessage('m2', 'bot-1', B),
      pageMessage('m3', 'bot-1', C),
    ])

    expect(versions.get(A)).toEqual({
      index: 1,
      total: 3,
      isLatest: false,
      siblingUrls: [artifactUrl(B), artifactUrl(C)],
    })
    expect(versions.get(B)).toMatchObject({ index: 2, total: 3, isLatest: false })
    expect(versions.get(C)).toMatchObject({ index: 3, total: 3, isLatest: true })
  })

  it('keeps a single page.html at total 1', () => {
    const versions = artifactVersionsOf([pageMessage('m1', 'bot-1', A)])

    expect(versions.get(A)).toEqual({
      index: 1,
      total: 1,
      isLatest: true,
      siblingUrls: [],
    })
  })

  it('leaves a document attachment out of the version list', () => {
    const versions = artifactVersionsOf([
      message('m1', 'bot-1', [
        {
          name: 'plan.md',
          mimeType: 'text/markdown',
          size: 10,
          ref: serverMediaRef(A),
          document: 'doc-1',
        },
      ]),
      message('m2', 'bot-1', [
        { name: 'plan.md', mimeType: 'text/markdown', size: 10, ref: serverMediaRef(B) },
      ]),
    ])

    expect(versions.has(A)).toBe(false)
    expect(versions.get(B)).toMatchObject({ total: 1, index: 1 })
  })

  it('separates the same file name from a different sender', () => {
    const versions = artifactVersionsOf([
      pageMessage('m1', 'bot-1', A),
      pageMessage('m2', 'bot-2', B),
    ])

    expect(versions.get(A)).toMatchObject({ total: 1 })
    expect(versions.get(B)).toMatchObject({ total: 1 })
  })

  it('tells senders apart by name when a message carries no sender id', () => {
    const versions = artifactVersionsOf([
      { ...pageMessage('m1', '', A), senderName: 'Bot One' },
      { ...pageMessage('m2', '', B), senderName: 'Bot Two' },
    ])

    expect(versions.get(A)).toMatchObject({ total: 1 })
    expect(versions.get(B)).toMatchObject({ total: 1 })
  })

  it('groups an NFD Korean name with the same NFC name', () => {
    const composed = '계획.html'
    const decomposed = composed.normalize('NFD')
    expect(decomposed).not.toBe(composed)
    const versions = artifactVersionsOf([
      pageMessage('m1', 'bot-1', A, decomposed),
      pageMessage('m2', 'bot-1', B, composed),
    ])

    expect(versions.get(A)).toMatchObject({ index: 1, total: 2, isLatest: false })
    expect(versions.get(B)).toMatchObject({ index: 2, total: 2, isLatest: true })
  })

  it('separates different file names from one sender', () => {
    const versions = artifactVersionsOf([
      pageMessage('m1', 'bot-1', A, 'page.html'),
      pageMessage('m2', 'bot-1', B, 'report.html'),
    ])

    expect(versions.get(A)).toMatchObject({ total: 1 })
    expect(versions.get(B)).toMatchObject({ total: 1 })
  })

  it('ignores attachments that are not pages', () => {
    const versions = artifactVersionsOf([
      message('m1', 'bot-1', [
        { name: 'report.pdf', mimeType: 'application/pdf', size: 100, ref: serverMediaRef(A) },
        { name: 'page.html', mimeType: 'text/html', size: 100 },
      ]),
    ])

    expect(versions.size).toBe(0)
  })
})
