import { afterEach, describe, expect, it, vi } from 'vitest'

const commands = vi.hoisted(() => ({ openDocumentTab: vi.fn(), openFilePreview: vi.fn() }))
const workspace = vi.hoisted(() => ({ openArtifactVersion: vi.fn() }))
vi.mock('../artifacts/commands', () => commands)
vi.mock('../workspace/workspaceStore', () => workspace)

const { openAttachment } = await import('./openAttachment')

const ID = 'ab'.repeat(32)

afterEach(() => vi.clearAllMocks())

describe('openAttachment from the Library', () => {
  it('opens documents, artifacts, and files where a chat attachment opens', async () => {
    await openAttachment(
      { name: 'Plan', mimeType: '', size: 0, document: 'document-1' },
      { artifacts: true },
    )
    expect(commands.openDocumentTab).toHaveBeenCalledWith('document-1')

    await openAttachment(
      { name: 'site.html', mimeType: 'text/html', size: 10, ref: `media://${ID}` },
      { artifacts: true },
    )
    expect(workspace.openArtifactVersion).toHaveBeenCalledWith(expect.stringContaining(ID), [], {
      name: 'site',
    })

    await openAttachment(
      { name: 'clip.mp4', mimeType: 'video/mp4', size: 10, ref: `media://${ID}` },
      { artifacts: true },
    )
    expect(commands.openFilePreview).toHaveBeenCalledWith({
      mediaId: ID,
      name: 'clip.mp4',
      mimeType: 'video/mp4',
      size: 10,
    })
  })
})
