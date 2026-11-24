import type { ImportRole } from "./types.js";

export interface MergeRecord {
  title: string;
  keptSourceId: string;
  sourceId: string;
  documentId: string;
  role: ImportRole;
}

export interface PossibleDocument {
  sourceId: string;
  documentId: string;
}

export interface PossibleGroup {
  title: string;
  documents: PossibleDocument[];
}

export interface TextFailure {
  sourceId: string;
  title: string;
}

export interface LinkFailure {
  fromSourceId: string;
  documentId: string;
  target: string;
  label: string;
}

/** Persisted on `import_runs.counts` so a stopped run can continue. */
export interface Tallies {
  created: number;
  updated: number;
  sourceIds: string[];
  merged: MergeRecord[];
  possible: PossibleGroup[];
  textCheck: TextFailure[];
  attachments: Record<string, number>;
  brokenLinks: LinkFailure[];
  missingLinks: LinkFailure[];
}

export function emptyTallies(): Tallies {
  return {
    created: 0,
    updated: 0,
    sourceIds: [],
    merged: [],
    possible: [],
    textCheck: [],
    attachments: {},
    brokenLinks: [],
    missingLinks: [],
  };
}

export function parseTallies(raw: string): Tallies {
  const parsed = JSON.parse(raw) as unknown;
  if (typeof parsed !== "object" || parsed === null) throw new Error("import run counts are unreadable");
  const record = parsed as Record<string, unknown>;
  const empty = emptyTallies();
  return {
    created: numberField(record, "created", empty.created),
    updated: numberField(record, "updated", empty.updated),
    sourceIds: stringList(record.sourceIds),
    merged: merges(record.merged),
    possible: groups(record.possible),
    textCheck: texts(record.textCheck),
    attachments: attachmentMap(record.attachments),
    brokenLinks: links(record.brokenLinks),
    missingLinks: links(record.missingLinks),
  };
}

function numberField(record: Record<string, unknown>, key: string, fallback: number): number {
  const value = record[key];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null && !Array.isArray(item));
}

function merges(value: unknown): MergeRecord[] {
  const out: MergeRecord[] = [];
  for (const item of recordList(value)) {
    if (typeof item.title !== "string" || typeof item.keptSourceId !== "string") continue;
    if (typeof item.sourceId !== "string" || typeof item.documentId !== "string" || !isRole(item.role)) continue;
    out.push({
      title: item.title,
      keptSourceId: item.keptSourceId,
      sourceId: item.sourceId,
      documentId: item.documentId,
      role: item.role,
    });
  }
  return out;
}

function groups(value: unknown): PossibleGroup[] {
  const out: PossibleGroup[] = [];
  for (const item of recordList(value)) {
    if (typeof item.title !== "string") continue;
    const documents: PossibleDocument[] = [];
    if (Array.isArray(item.documents)) {
      for (const document of item.documents) {
        if (typeof document !== "object" || document === null) continue;
        const row = document as Record<string, unknown>;
        if (typeof row.sourceId === "string" && typeof row.documentId === "string") {
          documents.push({ sourceId: row.sourceId, documentId: row.documentId });
        }
      }
    }
    out.push({ title: item.title, documents });
  }
  return out;
}

function texts(value: unknown): TextFailure[] {
  const out: TextFailure[] = [];
  for (const item of recordList(value)) {
    if (typeof item.sourceId === "string" && typeof item.title === "string") {
      out.push({ sourceId: item.sourceId, title: item.title });
    }
  }
  return out;
}

function links(value: unknown): LinkFailure[] {
  const out: LinkFailure[] = [];
  for (const item of recordList(value)) {
    if (typeof item.fromSourceId !== "string" || typeof item.documentId !== "string") continue;
    if (typeof item.target !== "string" || typeof item.label !== "string") continue;
    out.push({
      fromSourceId: item.fromSourceId,
      documentId: item.documentId,
      target: item.target,
      label: item.label,
    });
  }
  return out;
}

function attachmentMap(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) out[key] = count;
  }
  return out;
}

function isRole(value: unknown): value is ImportRole {
  return value === "page" || value === "collection" || value === "row" || value === "attachment" || value === "other";
}
