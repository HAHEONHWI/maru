/** Who attached an artifact. Mirrors `artifact.list` without importing the protocol package here. */
export type ArtifactListSender = { kind: 'user' } | { kind: 'bot'; id: string }

/** One row of `artifact.list`, plus the conversation title the app shows. */
export type ListedArtifact = {
  media: string
  name: string
  type: string
  size: number
  conversation: string
  message: string
  sender: ArtifactListSender
  time: string
  conversationTitle: string
  sessionKey: string | null
}

export type ArtifactListQuery = {
  sessionKey?: string
  conversationId?: string
  botId?: string
  limit?: number
  before?: string
}

export type ArtifactListPage = {
  artifacts: ListedArtifact[]
  more: boolean
  next?: string
  /** Set when the query named a session and that session is a conversation. */
  conversationId?: string
}

export type ArtifactListSupport = 'yes' | 'no' | 'unknown'

export type ArtifactListResult =
  { ok: true; page: ArtifactListPage } | { ok: false; missing: boolean }

export type ArtifactListApi = {
  support(): Promise<{ support: ArtifactListSupport }>
  list(query: ArtifactListQuery): Promise<ArtifactListResult>
}

export const ARTIFACT_LIST_CHANNELS = {
  support: 'artifact-list:support',
  list: 'artifact-list:list',
} as const
