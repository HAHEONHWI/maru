/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentInfo, Message } from '../../shared/assistant'
import { ChatLibraryMenu } from './ChatLibraryMenu'
import { UiProvider } from './ui'

const openAttachment = vi.hoisted(() => vi.fn(async () => undefined))
const attachments = vi.hoisted(() => ({ list: [] as AttachmentInfo[] }))

vi.mock('./openAttachment', () => ({ openAttachment }))
vi.mock('./context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./context')>()),
  useAssistantState: () => ({}),
  useSteadyAssistantState: () => ({}),
  useNow: () => 0,
}))
vi.mock('./store', () => ({
  selectTranscript: () => ({
    status: 'ready',
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        text: '',
        timestamp: 0,
        attachments: attachments.list,
        error: false,
        tool: null,
      } satisfies Message,
    ],
  }),
}))

afterEach(() => {
  cleanup()
  openAttachment.mockClear()
})

describe('ChatLibraryMenu', () => {
  it('opens a file in the same pane as a chat attachment and closes the dialog', () => {
    const report = {
      name: 'report.pdf',
      mimeType: 'application/pdf',
      size: 2048,
      ref: `media://${'ab'.repeat(32)}`,
    }
    attachments.list = [report]
    const onOpenChange = vi.fn()
    render(
      <UiProvider container={null}>
        <ChatLibraryMenu open onOpenChange={onOpenChange} trigger={false} />
      </UiProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /report\.pdf/ }))
    expect(openAttachment).toHaveBeenCalledWith(report, { artifacts: true })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
