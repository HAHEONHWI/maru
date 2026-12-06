import { describe, expect, it } from 'vitest'
import { artifactPaneBranch } from './artifact-ref'
import {
  FILE_PREVIEW_MEDIA_MAX_BYTES,
  FILE_PREVIEW_OFFICE_MAX_BYTES,
  FILE_PREVIEW_PDF_MAX_BYTES,
  FILE_PREVIEW_TEXT_MAX_BYTES,
  filePreviewKindOf,
  filePreviewOf,
  filePreviewRef,
  filePreviewTargetFromRef,
} from './file-preview'

const ID = 'ab'.repeat(32)

describe('filePreviewKindOf', () => {
  it.each([
    ['report.pdf', 'application/pdf', 'pdf'],
    ['report', 'application/pdf', 'pdf'],
    ['scan.PDF', 'application/octet-stream', 'pdf'],
    ['orders.csv', 'text/csv', 'csv'],
    ['orders.tsv', '', 'csv'],
    ['data.json', 'application/json', 'json'],
    ['feed', 'application/ld+json', 'json'],
    ['events.jsonl', 'application/octet-stream', 'text'],
    ['main.ts', 'video/mp2t', 'text'],
    ['notes.txt', 'text/plain; charset=utf-8', 'text'],
    ['Dockerfile', '', 'text'],
    ['build.log', 'application/octet-stream', 'text'],
    ['song.mp3', 'audio/mpeg', 'audio'],
    ['memo', 'audio/ogg; codecs=opus', 'audio'],
    ['clip.MOV', 'application/octet-stream', 'video'],
    ['capture', 'video/webm', 'video'],
    ['photo.jpg', 'application/octet-stream', 'image'],
    ['shot', 'image/png', 'image'],
    ['photo.heic', 'image/heic', 'none'],
    ['backup.zip', 'application/zip', 'none'],
    [
      'letter.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'office',
    ],
    ['notice.hwp', 'application/octet-stream', 'office'],
    ['notice.hwpx', '', 'office'],
    ['budget.xlsx', '', 'office'],
    ['deck.pptx', '', 'office'],
    ['memo', 'application/x-hwp', 'office'],
    ['old.doc', 'application/msword', 'none'],
  ])('%s (%s) is %s', (name, mimeType, kind) => {
    expect(filePreviewKindOf({ name, mimeType })).toBe(kind)
  })
})

describe('filePreviewOf', () => {
  it('falls back to the file card above the size limit', () => {
    expect(
      filePreviewOf({ name: 'a.pdf', mimeType: '', size: FILE_PREVIEW_PDF_MAX_BYTES + 1 }),
    ).toEqual({ kind: 'none', reason: 'too-large' })
    expect(
      filePreviewOf({ name: 'a.txt', mimeType: '', size: FILE_PREVIEW_TEXT_MAX_BYTES + 1 }),
    ).toEqual({ kind: 'none', reason: 'too-large' })
    expect(
      filePreviewOf({ name: 'a.docx', mimeType: '', size: FILE_PREVIEW_OFFICE_MAX_BYTES + 1 }),
    ).toEqual({ kind: 'none', reason: 'too-large' })
    expect(
      filePreviewOf({ name: 'a.mp4', mimeType: '', size: FILE_PREVIEW_PDF_MAX_BYTES + 1 }),
    ).toEqual({ kind: 'video' })
    expect(
      filePreviewOf({ name: 'a.mp4', mimeType: '', size: FILE_PREVIEW_MEDIA_MAX_BYTES + 1 }),
    ).toEqual({ kind: 'none', reason: 'too-large' })
    expect(filePreviewOf({ name: 'a.txt', mimeType: '', size: 10 })).toEqual({ kind: 'text' })
    expect(filePreviewOf({ name: 'a.bin', mimeType: '', size: 10 })).toEqual({
      kind: 'none',
      reason: 'type',
    })
  })
})

describe('file preview refs', () => {
  it('round-trips a target, including names with query characters', () => {
    const target = {
      mediaId: ID,
      name: 'Q1 & Q2 ?report#1.pdf',
      mimeType: 'application/pdf',
      size: 42,
    }
    const ref = filePreviewRef(target)
    expect(filePreviewTargetFromRef(ref)).toEqual(target)
    expect(artifactPaneBranch({ kind: 'artifact', ref })).toBe('attachment')
  })

  it('refuses anything but a media id', () => {
    expect(filePreviewTargetFromRef('attachment:../../etc/passwd?name=x')).toBeNull()
    expect(filePreviewTargetFromRef(`attachment:https://example.com/${ID}`)).toBeNull()
    expect(filePreviewTargetFromRef(`doc:${ID}`)).toBeNull()
    expect(filePreviewTargetFromRef(null)).toBeNull()
  })

  it('fills a missing name and a bad size', () => {
    expect(filePreviewTargetFromRef(`attachment:${ID}?size=-4`)).toEqual({
      mediaId: ID,
      name: ID.slice(0, 12),
      mimeType: '',
      size: 0,
    })
  })
})
