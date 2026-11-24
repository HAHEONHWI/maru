import type { Message } from '../../shared/assistant'
import { artifactUrl, isArtifactFile } from '../../shared/artifacts'
import { nfc } from '../../shared/nfc'
import { parseServerMediaRef } from '../../shared/local-files'

export type ArtifactVersion = {
  index: number
  total: number
  isLatest: boolean
  siblingUrls: string[]
}

export type ArtifactVersions = ReadonlyMap<string, ArtifactVersion>

type Entry = { mediaId: string; url: string }

function senderKey(message: Message): string {
  return message.senderId?.trim() || message.senderName?.trim() || message.role
}

/**
 * Same sender and same file name in one conversation are versions of one file artifact, oldest
 * first (spec 0035); the map is keyed by media id. Another conversation is separate.
 * A document attachment is not a version.
 */
export function artifactVersionsOf(messages: readonly Message[]): ArtifactVersions {
  const groups = new Map<string, Entry[]>()
  for (const message of messages) {
    const sender = senderKey(message)
    for (const attachment of message.attachments) {
      if (attachment.document) continue
      if (!isArtifactFile(attachment)) continue
      const mediaId = parseServerMediaRef(attachment.ref)
      if (!mediaId) continue
      const key = `${sender}\u0000${nfc(attachment.name)}`
      const entries = groups.get(key)
      const entry = { mediaId, url: artifactUrl(mediaId) }
      if (entries) entries.push(entry)
      else groups.set(key, [entry])
    }
  }

  const versions = new Map<string, ArtifactVersion>()
  for (const entries of groups.values()) {
    const total = entries.length
    entries.forEach((entry, position) => {
      versions.set(entry.mediaId, {
        index: position + 1,
        total,
        isLatest: position === total - 1,
        siblingUrls: entries.filter((_, other) => other !== position).map((other) => other.url),
      })
    })
  }
  return versions
}
