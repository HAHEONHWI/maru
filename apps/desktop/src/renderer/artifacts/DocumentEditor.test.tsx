/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { resetCatalog, startCatalog } from './catalog'
import { setDocumentsApi } from './client'
import { resetDocumentDocuments } from './documents'
import { DocumentEditor } from './DocumentEditor'
import { createDocumentsMemory, type DocumentsMemory } from './memory'
import { yToJson } from './collections/yjson'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
})

describe('DocumentEditor', () => {
  it('shows a title typed in one pane in the other pane', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field', body: 'River' }])
    startCatalog(api)
    render(
      <>
        <DocumentEditor documentId="document-plan" />
        <DocumentEditor documentId="document-plan" />
      </>,
    )
    const titles = (await screen.findAllByLabelText('Title')) as HTMLInputElement[]
    expect(titles).toHaveLength(2)
    const first = titles[0]
    expect(first?.value).toBe('Field')
    if (!first) return
    fireEvent.change(first, { target: { value: 'River documents' } })
    const after = screen.getAllByLabelText('Title') as HTMLInputElement[]
    expect(after[0]?.value).toBe('River documents')
    expect(after[1]?.value).toBe('River documents')
    expect(screen.getAllByRole('button', { name: '+ Add property' })).toHaveLength(2)
  })

  it('shows a title typed before deferred effects in the other pane', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field', body: 'River' }])
    startCatalog(api)
    const seen = new Promise<HTMLInputElement>((resolve, reject) => {
      let timeoutId = 0
      const observer = new MutationObserver(() => {
        const inputs = document.querySelectorAll('input[aria-label="Title"]')
        const first = inputs[0]
        if (inputs.length < 2 || !(first instanceof HTMLInputElement)) return
        observer.disconnect()
        clearTimeout(timeoutId)
        resolve(first)
      })
      timeoutId = window.setTimeout(() => {
        observer.disconnect()
        reject(new Error('title input did not mount'))
      }, 1000)
      observer.observe(document.body, { childList: true, subtree: true })
    })
    render(
      <>
        <DocumentEditor documentId="document-plan" />
        <DocumentEditor documentId="document-plan" />
      </>,
    )
    const first = await seen
    expect(first.value).toBe('Field')
    fireEvent.change(first, { target: { value: 'River documents' } })
    const after = screen.getAllByLabelText('Title') as HTMLInputElement[]
    expect(after.map((input) => input.value)).toEqual(['River documents', 'River documents'])
  })

  it('shows the parent collection schema instead of Add property', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      {
        id: 'collection-1',
        title: 'Tasks',
        kind: 'collection',
        schema: { status: { type: 'select', name: 'Status' } },
      },
      { id: 'document-row', title: 'Row', parent: 'collection-1' },
    ])
    startCatalog(api)
    render(<DocumentEditor documentId="document-row" />)
    expect(await screen.findByLabelText('Status')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '+ Add property' })).toBeNull()
  })

  it('edits every property type in the row header', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      {
        id: 'collection-1',
        title: 'Tasks',
        kind: 'collection',
        schema: {
          label: { type: 'text', name: 'Label' },
          rating: { type: 'number', name: 'Rating' },
          status: {
            type: 'select',
            name: 'Status',
            options: [
              { id: 'open', name: 'Open', color: 'gray' },
              { id: 'done', name: 'Done', color: 'green' },
            ],
          },
          tags: {
            type: 'multi_select',
            name: 'Tags',
            options: [{ id: 'a', name: 'Alpha', color: 'gray' }],
          },
          when: { type: 'date', name: 'When' },
          done: { type: 'checkbox', name: 'Done' },
          site: { type: 'url', name: 'Site' },
          mail: { type: 'email', name: 'Mail' },
          phone: { type: 'phone', name: 'Phone' },
          author: { type: 'relation', name: 'Author' },
          files: { type: 'files', name: 'Files' },
          made: { type: 'created', name: 'Made' },
          changed: { type: 'updated', name: 'Changed' },
          total: { type: 'snapshot', name: 'Total', origin: 'formula' },
        },
      },
      {
        id: 'document-row',
        title: 'Row',
        parent: 'collection-1',
        props: { total: { readOnly: true, origin: 'formula', value: 9 } },
      },
    ])
    startCatalog(api)
    render(<DocumentEditor documentId="document-row" />)
    expect(await screen.findByLabelText('Label')).toBeTruthy()
    expect((screen.getByLabelText('Made') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('Changed') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('Total') as HTMLInputElement).value).toBe('9')
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'fresh' } })
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'done' } })
    fireEvent.click(screen.getByLabelText('Tags Alpha'))
    fireEvent.change(screen.getByLabelText('When start'), { target: { value: '2026-02-03' } })
    fireEvent.click(screen.getByLabelText('Done'))
    fireEvent.change(screen.getByLabelText('Site'), { target: { value: 'https://example.com' } })
    fireEvent.change(screen.getByLabelText('Mail'), { target: { value: 'a@example.com' } })
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555' } })
    fireEvent.change(screen.getByLabelText('Author'), { target: { value: 'document-author' } })
    fireEvent.change(screen.getByLabelText('Files'), { target: { value: 'file-1' } })
    await waitFor(async () => {
      expect(await storedProps(api, 'document-row')).toMatchObject({
        label: 'fresh',
        rating: 4,
        status: 'done',
        tags: ['a'],
        when: { start: '2026-02-03' },
        done: true,
        site: 'https://example.com',
        mail: 'a@example.com',
        phone: '555',
        author: ['document-author'],
        files: ['file-1'],
      })
    })
  })
})

async function storedProps(api: DocumentsMemory, id: string): Promise<unknown> {
  const bytes = await api.state(id)
  const doc = new Y.Doc()
  if (bytes && bytes.byteLength > 0) Y.applyUpdate(doc, bytes)
  const props = doc.share.has('props') ? yToJson(doc.getMap('props')) : null
  doc.destroy()
  return props
}
