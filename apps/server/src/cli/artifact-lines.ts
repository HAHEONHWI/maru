import type { ArtifactListEntry } from "@chaeyn/maru-protocol";

/** Fields `maru artifact ls` prints for a document. A missing conversation is account-wide. */
export type ArtifactLineDocument = {
  readonly id: string;
  readonly title: string;
  readonly updated: string;
  readonly trashedAt: string | null;
  readonly conversation?: string | null;
};

export type ArtifactLineScope = {
  readonly conversation?: string;
  readonly bot?: string;
  /** Conversation ids owned by `--bot`. Used only when `bot` is set. */
  readonly conversations?: readonly string[];
};

/**
 * Documents that belong on `maru artifact ls`.
 * With no scope, every document that is not trashed is kept, including one with no conversation.
 * `--conversation` or `--bot` drops a document that has no conversation.
 */
export function selectArtifactDocuments(
  documents: readonly ArtifactLineDocument[],
  scope: ArtifactLineScope,
): ArtifactLineDocument[] {
  const scoped = scope.conversation !== undefined || scope.bot !== undefined;
  const allowed = new Set(scope.conversations ?? []);
  return documents.filter((document) => {
    if (document.trashedAt !== null) return false;
    if (!scoped) return true;
    const conversation = document.conversation;
    if (conversation === undefined || conversation === null || conversation.length === 0) return false;
    if (scope.conversation !== undefined && conversation !== scope.conversation) return false;
    if (scope.bot !== undefined && !allowed.has(conversation)) return false;
    return true;
  });
}

/** Newest first. A trashed document is left out. Two spaces separate each field. */
export function formatCombinedArtifactLines(
  artifacts: readonly ArtifactListEntry[],
  documents: readonly ArtifactLineDocument[],
): string {
  const rows = [
    ...artifacts.map((entry) => ({ time: entry.time, line: fileFields(entry).join("  ") })),
    ...documents
      .filter((document) => document.trashedAt === null)
      .map((document) => ({ time: document.updated, line: documentLine(document) })),
  ];
  rows.sort((left, right) => (left.time < right.time ? 1 : left.time > right.time ? -1 : 0));
  if (rows.length === 0) return "no artifacts\n";
  return rows.map((row) => `${row.line}\n`).join("");
}

function fileFields(entry: ArtifactListEntry): readonly string[] {
  const sender = entry.sender.kind === "user" ? "user" : `bot ${entry.sender.id}`;
  return ["file", entry.name, entry.type, String(entry.size), entry.conversation, entry.message, sender, entry.time].map(oneLine);
}

function documentLine(document: ArtifactLineDocument): string {
  const title = document.title.trim() === "" ? "Untitled" : document.title;
  return ["document", oneLine(title), document.id, oneLine(conversationOf(document)), document.updated].join("  ");
}

function conversationOf(document: ArtifactLineDocument): string {
  const conversation = document.conversation;
  if (conversation === undefined || conversation === null || conversation.length === 0) return "-";
  return conversation;
}

function oneLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ");
}
