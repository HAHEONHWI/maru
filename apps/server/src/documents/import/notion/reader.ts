import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../../../db/database.js";
import { DATABASE_FILENAME } from "../../../daemon/paths.js";
import { storeStream } from "../../../media/store.js";
import { BODY_LIMIT_BYTES } from "../../limits.js";
import { internalLinkCount } from "../links.js";
import type {
  AttachmentFailure,
  ConvertedDocument,
  DocumentImportReader,
  ExternalFile,
  ImportCounts,
  SkippedItem,
} from "../types.js";
import { renderBlocks, type HostedLoad, type RenderBag, type RenderContext } from "./blocks.js";
import { createNotionClient, type NotionBlock, type NotionClient, type NotionPage } from "./client.js";
import { downloadFile, loadHostedFile, type HostedFileLink } from "./files.js";
import { packPieces, type TextPiece } from "./split.js";

export interface LoadNotionOptions {
  readonly label: string;
  readonly dataDir: string;
  readonly secret?: string;
  readonly origin?: string;
  readonly fetch?: typeof fetch;
  readonly clock?: { now(): number; sleep(ms: number): Promise<void> };
  readonly client?: NotionClient;
  readonly now?: string;
  readonly bodyLimit?: number;
  readonly dryRun?: boolean;
  readonly storeFile?: (name: string, type: string, bytes: Uint8Array) => Promise<string>;
}

interface BuiltPage {
  readonly page: NotionPage;
  readonly piece: TextPiece;
  readonly attachments: readonly { readonly name: string }[];
  readonly childIds: readonly string[];
  parentSourceId: string | null;
  position: string;
}

/**
 * Read Notion pages and return a filled reader. `documents()` stays synchronous
 * after this resolves (spec 0040 §7.2).
 */
export async function loadNotionReader(options: LoadNotionOptions): Promise<DocumentImportReader> {
  const client =
    options.client ??
    createNotionClient({
      secret: options.secret ?? "",
      ...(options.origin === undefined ? {} : { origin: options.origin }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.clock === undefined ? {} : { clock: options.clock }),
    });
  const nowMs = clockMs(options.now);
  const nowText = options.now ?? new Date(nowMs).toISOString();
  const limit = options.bodyLimit ?? BODY_LIMIT_BYTES;
  const fetchImpl = options.fetch ?? fetch;
  const held: { database: DatabaseSync | null } = { database: null };

  const store = async (name: string, type: string, bytes: Uint8Array): Promise<string> => {
    if (options.storeFile !== undefined) return options.storeFile(name, type, bytes);
    held.database ??= openDatabase(join(options.dataDir, DATABASE_FILENAME));
    const stored = await storeStream({
      db: held.database,
      dataDir: options.dataDir,
      body: oneChunk(bytes),
      name: mediaName(name),
      type: mediaType(type),
      now: nowText,
    });
    return stored.id;
  };

  try {
    return await readPages(options.label, client, store, fetchImpl, nowMs, limit, options.dryRun === true);
  } finally {
    held.database?.close();
  }
}

async function readPages(
  label: string,
  client: NotionClient,
  store: (name: string, type: string, bytes: Uint8Array) => Promise<string>,
  fetchImpl: typeof fetch,
  nowMs: number,
  limit: number,
  dryRun: boolean,
): Promise<DocumentImportReader> {
  const found = await client.searchPages();
  const pages: NotionPage[] = [];
  let archived = 0;
  let databaseRows = 0;
  for (const page of found) {
    if (page.archived) {
      archived += 1;
      continue;
    }
    if (page.parent.type === "database") {
      databaseRows += 1;
      continue;
    }
    pages.push(page);
  }
  const titles = new Map(pages.map((page) => [page.id, page.title]));
  const owners = new Map<string, string>();
  const childCache = new Map<string, readonly NotionBlock[]>();
  const children = async (id: string): Promise<readonly NotionBlock[]> => {
    const hit = childCache.get(id);
    if (hit !== undefined) return hit;
    const list = await client.children(id);
    childCache.set(id, list);
    return list;
  };
  const visiting = new Set<string>();
  const failures: AttachmentFailure[] = [];
  const externalFiles: ExternalFile[] = [];
  const skippedTypes = new Map<string, number>();
  const built: BuiltPage[] = [];

  for (const page of pages) {
    const bag = bagFor(page.id, owners);
    const ctx: RenderContext = {
      titles,
      children,
      visiting,
      loadHosted: (block, file) => loadOne(block, file, client, store, fetchImpl, nowMs, dryRun),
    };
    const piece = await renderBlocks(await children(page.id), ctx, bag);
    absorb(page.title, bag, failures, externalFiles, skippedTypes);
    built.push({
      page,
      piece,
      attachments: bag.attachments,
      childIds: bag.childPageIds,
      parentSourceId: null,
      position: "a0",
    });
  }

  const imported = new Set(pages.map((page) => page.id));
  const childOrder = new Map(built.map((item) => [item.page.id, item.childIds]));
  const searchIndex = new Map(pages.map((page, index) => [page.id, index]));
  const groups = new Map<string | null, BuiltPage[]>();
  for (const item of built) {
    const parent = parentOf(item.page, owners, imported);
    item.parentSourceId = parent;
    const list = groups.get(parent) ?? [];
    list.push(item);
    groups.set(parent, list);
  }
  for (const [parent, list] of groups) assignPositions(parent, list, childOrder, searchIndex);

  const documents: ConvertedDocument[] = [];
  for (const item of built) documents.push(...documentsOf(item, limit));
  const skipped = skippedItems(archived, databaseRows, skippedTypes);
  const counts = countDocuments(documents);

  return {
    kind: "notion",
    label,
    ownerConfirmed: false,
    sourceCounts: () => counts,
    skipped: () => skipped,
    missing: () => [],
    attachmentFailures: () => failures,
    externalFiles: () => externalFiles,
    brokenTargets: () => [],
    documents: () => documents,
  };
}

async function loadOne(
  block: NotionBlock,
  file: HostedFileLink,
  client: NotionClient,
  store: (name: string, type: string, bytes: Uint8Array) => Promise<string>,
  fetchImpl: typeof fetch,
  nowMs: number,
  dryRun: boolean,
): Promise<HostedLoad> {
  const loaded = await loadHostedFile({
    blockId: block.id,
    link: file,
    now: nowMs,
    readBlock: (id) => client.block(id),
    download: (url) => downloadFile(url, fetchImpl),
  });
  if (loaded.kind === "failed") return loaded;
  if (dryRun) return { kind: "file", id: "0".repeat(64), name: loaded.name };
  try {
    const id = await store(loaded.name, loaded.type, loaded.bytes);
    return { kind: "file", id, name: loaded.name };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "download failed";
    return { kind: "failed", name: loaded.name, reason: bounded(reason, 500, "download failed") };
  }
}

function documentsOf(item: BuiltPage, limit: number): ConvertedDocument[] {
  const packed = packPieces([item.piece], limit);
  const parts = packed.length === 0 ? [{ markdown: "", words: "" }] : packed;
  return parts.map((part, index) => {
    const number = index + 1;
    const first = index === 0;
    return {
      sourceId: first ? item.page.id : `${item.page.id}:part:${String(number)}`,
      kind: "page",
      parentSourceId: item.parentSourceId,
      position: first ? item.position : `${item.position}/${String(number)}`,
      title: first ? item.page.title : `${item.page.title} (${String(number)})`,
      body: part.markdown,
      created: item.page.created,
      updated: item.page.updated,
      sourcePlain: part.words,
      props: {},
      ...(first && item.attachments.length > 0 ? { attachments: item.attachments } : {}),
    };
  });
}

function parentOf(page: NotionPage, owners: ReadonlyMap<string, string>, imported: ReadonlySet<string>): string | null {
  if (page.parent.type === "page") return imported.has(page.parent.id) ? page.parent.id : null;
  if (page.parent.type === "block") {
    const owner = owners.get(page.parent.id);
    if (owner === undefined || owner === page.id || !imported.has(owner)) return null;
    return owner;
  }
  return null;
}

function assignPositions(
  parent: string | null,
  list: readonly BuiltPage[],
  childOrder: ReadonlyMap<string, readonly string[]>,
  searchIndex: ReadonlyMap<string, number>,
): void {
  const preferred = parent === null ? [] : (childOrder.get(parent) ?? []);
  const rank = new Map(preferred.map((id, index) => [id, index]));
  const ordered = [...list].sort((left, right) => {
    const leftRank = rank.get(left.page.id);
    const rightRank = rank.get(right.page.id);
    if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
    if (leftRank !== undefined) return -1;
    if (rightRank !== undefined) return 1;
    return (searchIndex.get(left.page.id) ?? 0) - (searchIndex.get(right.page.id) ?? 0);
  });
  for (let index = 0; index < ordered.length; index += 1) {
    const item = ordered[index];
    if (item !== undefined) item.position = `a${String(index)}`;
  }
}

function bagFor(pageId: string, owners: Map<string, string>): RenderBag {
  return {
    attachments: [],
    externalFiles: [],
    failures: [],
    childPageIds: [],
    skipped: new Map(),
    claim: (blockId) => {
      if (!owners.has(blockId)) owners.set(blockId, pageId);
    },
  };
}

function absorb(
  title: string,
  bag: RenderBag,
  failures: AttachmentFailure[],
  externalFiles: ExternalFile[],
  skippedTypes: Map<string, number>,
): void {
  const page = bounded(title, 512, "Untitled");
  for (const failure of bag.failures) {
    failures.push({
      page,
      name: bounded(failure.name, 1024, "file"),
      reason: bounded(failure.reason, 500, "download failed"),
    });
  }
  for (const file of bag.externalFiles) {
    const url = bounded(file.url, 2000, "");
    if (url.length > 0) externalFiles.push({ page, url });
  }
  for (const [type, count] of bag.skipped) skippedTypes.set(type, (skippedTypes.get(type) ?? 0) + count);
}

function skippedItems(archived: number, databaseRows: number, types: ReadonlyMap<string, number>): SkippedItem[] {
  const items: SkippedItem[] = [];
  if (archived > 0) items.push({ rule: "archived", count: archived, role: "other" });
  if (databaseRows > 0) items.push({ rule: "database row", count: databaseRows, role: "other" });
  const names = [...types.keys()].sort();
  for (const type of names) {
    const count = types.get(type) ?? 0;
    if (count > 0) items.push({ rule: `unsupported block: ${type}`, count, type, role: "other" });
  }
  items.push({ rule: "comments", count: 0, role: "other" });
  return items;
}

function countDocuments(documents: readonly ConvertedDocument[]): ImportCounts {
  let pages = 0;
  let attachments = 0;
  let links = 0;
  for (const document of documents) {
    if (document.kind === "page") pages += 1;
    attachments += document.attachments?.length ?? 0;
    links += internalLinkCount(document.body);
  }
  return {
    pages,
    collections: 0,
    rows: 0,
    properties: [],
    propertyValues: [],
    relationEdges: [],
    attachments,
    internalLinks: links,
  };
}

function oneChunk(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      let sent = false;
      return {
        next(): Promise<IteratorResult<Uint8Array>> {
          if (sent) return Promise.resolve({ done: true, value: undefined });
          sent = true;
          return Promise.resolve({ done: false, value: bytes });
        },
      };
    },
  };
}

function clockMs(now: string | undefined): number {
  if (now === undefined) return Date.now();
  const parsed = Date.parse(now);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function mediaName(value: string): string {
  const cleaned = visible(value);
  return cleaned.length === 0 ? "file" : cleaned;
}

function mediaType(value: string): string {
  const type = visible(value.split(";")[0] ?? "");
  if (type.length === 0 || type.length > 200) return "application/octet-stream";
  return type;
}

function visible(value: string): string {
  let out = "";
  for (const char of value.trim()) {
    const code = char.codePointAt(0);
    if (code === undefined || code < 32 || code === 127) continue;
    out += char;
  }
  return out.length > 200 ? out.slice(0, 200) : out;
}

function bounded(value: string, max: number, fallback: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  const text = flat.length === 0 ? fallback : flat;
  return text.length > max ? text.slice(0, max) : text;
}
