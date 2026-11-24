import { describe, expect, it } from 'vitest'
import type { ListedArtifact } from '../../shared/artifactList'
import { artifactChoices, type ChoiceDocument } from './combinedList'

const file = (name: string, time: string, conversation = 'conv-weekly'): ListedArtifact => ({
  media: 'a'.repeat(64),
  name,
  type: 'text/html',
  size: 12,
  conversation,
  message: `msg-${name}`,
  sender: { kind: 'bot', id: 'chief' },
  time,
  conversationTitle: conversation === 'conv-weekly' ? 'Weekly plan' : 'Other chat',
  sessionKey: 'agent:chief:main',
})

const document = (
  id: string,
  title: string,
  updated: string,
  extra: Partial<ChoiceDocument> = {},
): ChoiceDocument => ({
  id,
  title,
  kind: 'page',
  updated,
  trashedAt: null,
  ...extra,
})

describe('artifactChoices', () => {
  it('lists a file and a document newest first and drops the trash', () => {
    const choices = artifactChoices({
      files: [file('report.html', '2026-01-02T00:00:00.000Z')],
      documents: [
        document('doc-new', '', '2026-01-03T00:00:00.000Z'),
        document('doc-old', 'Plan', '2026-01-01T00:00:00.000Z', { kind: 'collection' }),
        document('doc-gone', 'Gone', '2026-01-04T00:00:00.000Z', {
          trashedAt: '2026-01-04T00:00:00.000Z',
        }),
      ],
    })
    expect(choices.map((choice) => choice.title)).toEqual(['Untitled', 'report.html', 'Plan'])
    expect(choices[0]).toMatchObject({
      kind: 'document',
      documentId: 'doc-new',
      detail: 'Document · 2026-01-03',
    })
    expect(choices[2]).toMatchObject({ detail: 'Collection · 2026-01-01' })
  })

  it('filters NFC titles and keeps a document with no conversation on the account list', () => {
    const composed = '계획'
    const choices = artifactChoices({
      files: [file('report.html', '2026-01-02T00:00:00.000Z')],
      documents: [document('doc-plan', composed.normalize('NFD'), '2026-01-03T00:00:00.000Z')],
      query: composed,
    })
    expect(choices.map((choice) => choice.title)).toEqual([composed])
  })

  it('keeps one conversation and hides another, a document with none, and the trash', () => {
    const choices = artifactChoices({
      files: [file('report.html', '2026-01-02T00:00:00.000Z')],
      documents: [
        document('doc-here', 'Weekly brief', '2026-01-03T00:00:00.000Z', {
          conversation: 'conv-weekly',
        }),
        document('doc-there', 'Other plan', '2026-01-03T00:00:00.000Z', {
          conversation: 'conv-other',
        }),
        document('doc-own', 'Personal page', '2026-01-03T00:00:00.000Z', { conversation: null }),
        document('doc-gone', 'Gone brief', '2026-01-04T00:00:00.000Z', {
          conversation: 'conv-weekly',
          trashedAt: '2026-01-04T00:00:00.000Z',
        }),
      ],
      scope: { conversationId: 'conv-weekly' },
    })
    expect(choices.map((choice) => choice.title)).toEqual(['Weekly brief', 'report.html'])
    expect(choices[0]).toMatchObject({ detail: 'Document · Weekly plan · 2026-01-03' })
  })

  it('shows no documents when the conversation did not resolve', () => {
    const choices = artifactChoices({
      files: [],
      documents: [document('doc-own', 'Personal page', '2026-01-03T00:00:00.000Z')],
      scope: { conversationId: null },
    })
    expect(choices).toEqual([])
  })
})
