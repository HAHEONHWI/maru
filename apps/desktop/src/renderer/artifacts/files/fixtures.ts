import type { ArtifactBytesResult } from '../../../shared/artifacts'
import type { FilePreviewTarget } from '../../../shared/file-preview'

export type FixtureKind = 'pdf' | 'text' | 'csv' | 'json' | 'unknown'

const encoder = new TextEncoder()

function pdfText(lines: readonly string[]): string {
  const escaped = lines.map((line) => line.replace(/[\\()]/g, (char) => `\\${char}`))
  return [
    'BT /F1 22 Tf 72 720 Td',
    `(${escaped[0] ?? ''}) Tj`,
    '/F1 12 Tf',
    ...escaped.slice(1).map((line) => `0 -22 Td (${line}) Tj`),
    'ET',
  ].join('\n')
}

export function samplePdf(pages: readonly (readonly string[])[]): Uint8Array {
  const objects: string[] = []
  const pageIds = pages.map((_, index) => 4 + index * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((lines, index) => {
    const pageId = pageIds[index] ?? 0
    const stream = pdfText(lines)
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(pageId + 1)} 0 R >>`
    objects[pageId + 1] = `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`
  })
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length
    body += `${String(id)} 0 obj\n${objects[id] ?? ''}\nendobj\n`
  }
  const xref = body.length
  body += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id += 1) {
    body += `${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`
  return encoder.encode(body)
}

const TEXT = `import { readFile } from 'node:fs/promises'

export async function wordCount(path: string): Promise<number> {
  const text = await readFile(path, 'utf8')
  return text.split(/\\s+/).filter(Boolean).length
}

console.log(await wordCount('notes/launch-brief.md'))
`

const CSV = `region,quarter,orders,revenue
North,Q1,1204,"48,160"
North,Q2,1388,"55,520"
South,Q1,982,"39,280"
South,Q2,1101,"44,040"
"East, coast",Q1,640,"25,600"
`

const JSON_TEXT =
  '{"report":"launch","owners":["Test Person"],"steps":[{"name":"draft","done":true},{"name":"review","done":false}]}'

const FIXTURES: Record<FixtureKind, { target: FilePreviewTarget; bytes: () => Uint8Array }> = {
  pdf: {
    target: {
      mediaId: 'a1'.repeat(32),
      name: 'launch-brief.pdf',
      mimeType: 'application/pdf',
      size: 0,
    },
    bytes: () =>
      samplePdf([
        [
          'Launch brief',
          'The launch moves to the second week of the quarter.',
          'Owners: Test Person, Research bot.',
          'Search for the word budget to see matches on both pages.',
          'The budget stays inside the plan agreed last month.',
        ],
        ['Appendix', 'Budget lines are listed in the shared table.', 'Contact: test@example.com'],
      ]),
  },
  text: {
    target: {
      mediaId: 'b2'.repeat(32),
      name: 'word-count.ts',
      mimeType: 'text/plain',
      size: TEXT.length,
    },
    bytes: () => encoder.encode(TEXT),
  },
  csv: {
    target: {
      mediaId: 'd4'.repeat(32),
      name: 'orders.csv',
      mimeType: 'text/csv',
      size: CSV.length,
    },
    bytes: () => encoder.encode(CSV),
  },
  json: {
    target: {
      mediaId: 'e5'.repeat(32),
      name: 'launch.json',
      mimeType: 'application/json',
      size: JSON_TEXT.length,
    },
    bytes: () => encoder.encode(JSON_TEXT),
  },
  unknown: {
    target: {
      mediaId: 'c3'.repeat(32),
      name: 'site-backup.zip',
      mimeType: 'application/zip',
      size: 18_874_368,
    },
    bytes: () => new Uint8Array(0),
  },
}

export function fixtureTarget(kind: FixtureKind): FilePreviewTarget {
  const fixture = FIXTURES[kind]
  return kind === 'pdf' ? { ...fixture.target, size: fixture.bytes().byteLength } : fixture.target
}

export function fixtureBytes(mediaId: string): ArtifactBytesResult {
  const fixture = Object.values(FIXTURES).find((entry) => entry.target.mediaId === mediaId)
  if (!fixture) return { ok: false, error: 'This file is not in the media store.' }
  return { ok: true, bytes: fixture.bytes() }
}
