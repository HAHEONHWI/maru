/** @vitest-environment jsdom */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AttachmentInfo, Message } from '../../../shared/assistant'
import type { AssistantState, Transcript } from '../../assistant/store'
import { FRESH_FILE_WINDOW_MS, freshFileTargets, useFreshFileOpener } from './freshFiles'

vi.mock('../commands', () => ({ openFilePreview: vi.fn() }))

const NOW = 1_800_000_000_000
const PDF_ID = 'ab'.repeat(32)

function file(name: string, mimeType: string, id = PDF_ID): AttachmentInfo {
  return { name, mimeType, size: 1200, ref: `media://${id}` }
}

function message(id: string, attachments: AttachmentInfo[], extra: Partial<Message> = {}): Message {
  return {
    id,
    role: 'assistant',
    text: '',
    timestamp: NOW - 1000,
    attachments,
    error: false,
    tool: null,
    ...extra,
  }
}

function ready(...messages: Message[]): Transcript {
  return { status: 'ready', messages }
}

describe('freshFileTargets', () => {
  const before = ready(message('m1', []))

  it('opens a file a bot sends now', () => {
    const after = ready(message('m1', []), message('m2', [file('report.pdf', 'application/pdf')]))
    expect(freshFileTargets(before, after, NOW)).toEqual([
      { mediaId: PDF_ID, name: 'report.pdf', mimeType: 'application/pdf', size: 1200 },
    ])
  })

  it('leaves alone history, my own files, old messages, and files without a pane view', () => {
    const pdf = file('report.pdf', 'application/pdf')
    expect(freshFileTargets(before, before, NOW)).toEqual([])
    expect(freshFileTargets({ status: 'loading' }, ready(message('m2', [pdf])), NOW)).toEqual([])
    expect(freshFileTargets(before, ready(message('m2', [pdf], { role: 'user' })), NOW)).toEqual([])
    expect(
      freshFileTargets(
        before,
        ready(message('m2', [pdf], { timestamp: NOW - FRESH_FILE_WINDOW_MS - 1 })),
        NOW,
      ),
    ).toEqual([])
    expect(
      freshFileTargets(before, ready(message('m2', [file('backup.zip', 'application/zip')])), NOW),
    ).toEqual([])
    expect(
      freshFileTargets(before, ready(message('m2', [file('page.html', 'text/html')])), NOW),
    ).toEqual([])
    expect(
      freshFileTargets(
        before,
        ready(
          message('m2', [
            {
              name: 'local.pdf',
              mimeType: 'application/pdf',
              size: 1,
              localPath: '/tmp/local.pdf',
            },
          ]),
        ),
        NOW,
      ),
    ).toEqual([])
  })
})

describe('useFreshFileOpener', () => {
  it('opens fresh files of the open conversation only', () => {
    const view = (key: string) => ({ view: { session: { key } } }) as unknown as AssistantState
    const withTranscript = (key: string, transcript: Transcript) =>
      ({ ...view(key), transcripts: { [key]: transcript } }) as unknown as AssistantState
    let state = withTranscript('agent:a:main', ready())
    const listeners = new Set<() => void>()
    const store = {
      getState: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    const open = vi.fn()
    const sent = message('m1', [file('clip.mp4', 'video/mp4')], { timestamp: Date.now() })
    const { unmount } = renderHook(() => useFreshFileOpener(store, open))
    state = withTranscript('agent:a:main', ready(sent))
    for (const listener of listeners) listener()
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]?.[0]).toMatchObject({ name: 'clip.mp4' })

    state = withTranscript('agent:b:main', ready())
    for (const listener of listeners) listener()
    state = withTranscript(
      'agent:a:main',
      ready(sent, message('m2', [file('b.pdf', 'application/pdf')])),
    )
    for (const listener of listeners) listener()
    expect(open).toHaveBeenCalledTimes(1)
    unmount()
    expect(listeners.size).toBe(0)
  })
})
