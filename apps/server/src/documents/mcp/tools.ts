import { randomBytes, randomUUID } from "node:crypto";
import {
  array,
  collectionFilter,
  collectionSort,
  isPlainObject,
  parse,
  type Params,
} from "@chaeyn/maru-protocol";
import { fromJsonSchema, McpServer, type JsonSchemaType } from "@modelcontextprotocol/server";
import * as Y from "yjs";
import { DaemonError } from "../../daemon/errors.js";
import { MethodError } from "../../protocol/errors.js";
import { yToJson, replaceProps } from "../derive-props.js";
import { aliasesOf, linksIn, resolveWikiLinks, type LinkTarget } from "../links.js";
import { applyTextDiff } from "../text-diff.js";
import { pathOf, resolveRef, type PathDocument } from "./paths.js";
import type { McpDocument, DocumentsMcpSession } from "./session.js";

const READ_ONLY = "This token can only search, read, and list.";
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

type Args = Record<string, unknown>;

export function documentsMcpServer(session: DocumentsMcpSession): McpServer {
  const server = new McpServer({ name: "maru-documents", version: "1.0.0" });
  tool(
    server,
    "search_documents",
    "Search documents",
    "Search documents by words. Returns each document's id, path, title, snippet, and updated time.",
    searchSchema,
    (args) => searchDocumentsTool(session, args),
  );
  tool(
    server,
    "read_document",
    "Read a document",
    "Read one document by id or path, including properties, body, outgoing links, and the backlink count. An ambiguous path returns the matching documents.",
    readSchema,
    (args) => readDocumentTool(session, args),
  );
  tool(
    server,
    "list_documents",
    "List documents",
    "List the child documents of a path or parent, or the rows of a collection.",
    listSchema,
    (args) => listDocumentsTool(session, args),
  );
  tool(
    server,
    "write_document",
    "Write a document",
    "Create a document or replace the body and properties of an existing document. Wiki links of the form [[Title]] are resolved.",
    writeSchema,
    (args) => writeDocumentTool(session, args),
  );
  tool(
    server,
    "edit_document",
    "Edit a document",
    "Replace one exact occurrence of text in a document. Refused when the text occurs zero times or more than once.",
    editSchema,
    (args) => editDocumentTool(session, args),
  );
  tool(
    server,
    "add_to_inbox",
    "Add to inbox",
    "Append a dated entry to the Inbox document at the root, creating that document on first use.",
    inboxSchema,
    (args) => inboxTool(session, args),
  );
  return server;
}

async function searchDocumentsTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  const query = requiredString(args.query, "query");
  if (query.trim().length === 0) throw new MethodError("invalid_params", "the query is empty");
  const limit = boundedInt(args.limit, 1, 20, 20);
  const collection = optionalString(args.collection, "collection");
  const documents = await session.documents();
  const within = collection === undefined ? undefined : requireOne(documents, collection).id;
  const found = await session.search(query, limit, within);
  return {
    documents: found.documents.map((document) => ({
      id: document.id,
      path: document.path.length === 0 ? document.title : `${document.path}/${document.title}`,
      title: document.title,
      snippet: document.snippet,
      updated: document.updated,
    })),
  };
}

async function readDocumentTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  const id = optionalString(args.id, "id");
  const path = optionalString(args.path, "path");
  const ref = id ?? path;
  if (ref === undefined) throw new MethodError("invalid_params", "id or path is required");
  const documents = await session.documents();
  const found = resolveRef(documents, ref);
  if (found.status === "none") throw new MethodError("not_found", `no document ${ref}`);
  if (found.status === "many") {
    return { candidates: found.documents.map((document) => candidate(documents, document)) };
  }
  return readOne(session, documents, found.document.id);
}

async function listDocumentsTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  const documents = await session.documents();
  const collection = optionalString(args.collection, "collection");
  if (collection !== undefined) {
    const target = requireOne(documents, collection);
    if (target.kind !== "collection") throw new MethodError("invalid_params", "collection.query needs a collection");
    const filters = parseFilters(args.filters);
    const sorts = parseSorts(args.sorts);
    const limit = boundedInt(args.limit, 1, 10_000, 100);
    const cursor = optionalString(args.cursor, "cursor");
    const queried = await session.query({
      id: target.id,
      ...(filters === undefined ? {} : { filters }),
      ...(sorts === undefined ? {} : { sorts }),
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    return { kind: "collection", rows: queried.rows, groups: queried.groups, nextCursor: queried.nextCursor };
  }
  const parentArg = optionalString(args.parent, "parent");
  const pathArg = optionalString(args.path, "path");
  const parent = parentArg !== undefined ? requireOne(documents, parentArg).id : pathArg !== undefined ? requireOne(documents, pathArg).id : null;
  const limit = boundedInt(args.limit, 1, 10_000, 100);
  const cursor = optionalString(args.cursor, "cursor");
  const children = documents
    .filter((document) => document.parent === parent && document.trashedAt === null)
    .sort((left, right) => comparePosition(left, right));
  const start = cursor === undefined ? 0 : children.findIndex((document) => document.id === cursor) + 1;
  if (cursor !== undefined && start === 0) throw new MethodError("invalid_params", "the cursor is unknown");
  const page = children.slice(start, start + limit);
  const last = page.at(-1);
  const nextCursor = start + page.length < children.length && last !== undefined ? last.id : null;
  return {
    kind: "children",
    documents: page.map((document) => ({ id: document.id, title: document.title, path: pathOf(documents, document.id), updated: document.updated })),
    nextCursor,
  };
}

async function writeDocumentTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  refuseWrite(session);
  const documents = await session.documents();
  const idArg = optionalString(args.id, "id");
  const pathArg = optionalString(args.path, "path");
  const titleArg = optionalString(args.title, "title");
  const parentArg = optionalString(args.parent, "parent");
  const body = optionalString(args.body, "body");
  const props = propsOf(args.props);
  const parentSet = parentArg !== undefined;
  const parentId = parentArg === undefined ? null : requireOne(documents, parentArg).id;

  let existing: McpDocument | null = null;
  if (idArg !== undefined) {
    const found = resolveRef(documents, idArg);
    if (found.status === "many") throw new MethodError("conflict", "the path matches more than one document");
    if (found.status === "one") existing = documentById(documents, found.document.id);
  }
  if (existing === null && pathArg !== undefined) {
    const found = resolveRef(documents, pathArg);
    if (found.status === "many") throw new MethodError("conflict", "the path matches more than one document");
    if (found.status === "one") existing = documentById(documents, found.document.id);
  }
  if (existing === null && idArg !== undefined && pathArg === undefined && !ID_PATTERN.test(idArg)) {
    throw new MethodError("not_found", `no document ${idArg}`);
  }

  const id = existing === null
    ? await createDocument(session, documents, { idArg, pathArg, titleArg, body, props, parentSet, parentId })
    : await updateDocument(session, documents, existing, { titleArg, body, props, parentSet, parentId });
  await session.audit(id);
  return readOne(session, await session.documents(), id);
}

async function editDocumentTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  refuseWrite(session);
  const id = requiredString(args.id, "id");
  const oldText = requiredString(args.old_text, "old_text");
  const newText = requiredString(args.new_text, "new_text");
  if (oldText.length === 0) throw new MethodError("invalid_params", "old_text is empty");
  const documents = await session.documents();
  const found = resolveRef(documents, id);
  if (found.status !== "one" || found.document.id !== id) throw new MethodError("not_found", `no document ${id}`);
  const doc = await session.sync(id);
  const body = doc.getText("body").toJSON();
  const count = countOf(body, oldText);
  if (count === 0) throw new MethodError("invalid_params", "old_text does not occur");
  if (count > 1) throw new MethodError("invalid_params", "old_text occurs more than once");
  const next = resolveWikiLinks(body.replace(oldText, newText), linkTargets(documents));
  await changeDoc(session, id, (live) => {
    applyTextDiff(live.getText("body"), next);
  });
  await session.audit(id);
  return readOne(session, await session.documents(), id);
}

async function inboxTool(session: DocumentsMcpSession, args: Args): Promise<unknown> {
  refuseWrite(session);
  const text = requiredString(args.text, "text");
  const title = optionalString(args.title, "title");
  const documents = await session.documents();
  const roots = documents.filter((document) => document.parent === null && document.trashedAt === null && document.title === "Inbox");
  if (roots.length > 1) throw new MethodError("conflict", "more than one document is titled Inbox");
  const entry = inboxEntry(session.now().slice(0, 10), text, title);
  const existing = roots[0];
  if (existing === undefined) {
    const id = newId();
    await session.create({
      id,
      kind: "page",
      parent: null,
      position: nextPosition(documents, null),
      key: randomUUID(),
      title: "Inbox",
      body: `${entry}\n`,
    });
    await session.audit(id);
    return readOne(session, await session.documents(), id);
  }
  const doc = await session.sync(existing.id);
  const body = doc.getText("body").toJSON();
  const next = body.trim().length === 0 ? `${entry}\n` : `${body.replace(/\s*$/u, "")}\n\n${entry}\n`;
  await changeDoc(session, existing.id, (live) => {
    applyTextDiff(live.getText("body"), next);
  });
  await session.audit(existing.id);
  return readOne(session, await session.documents(), existing.id);
}

async function createDocument(
  session: DocumentsMcpSession,
  documents: readonly McpDocument[],
  input: {
    readonly idArg: string | undefined;
    readonly pathArg: string | undefined;
    readonly titleArg: string | undefined;
    readonly body: string | undefined;
    readonly props: Record<string, unknown> | undefined;
    readonly parentSet: boolean;
    readonly parentId: string | null;
  },
): Promise<string> {
  let parent = input.parentSet ? input.parentId : null;
  let title = input.titleArg;
  if (input.pathArg !== undefined) {
    const segments = input.pathArg.split("/");
    if (segments.some((segment) => segment.length === 0)) throw new MethodError("invalid_params", "the path is invalid");
    const last = segments.at(-1);
    if (title === undefined) title = last;
    if (!input.parentSet && segments.length > 1) {
      parent = requireOne(documents, segments.slice(0, -1).join("/")).id;
    }
  }
  if (title === undefined || title.length === 0) throw new MethodError("invalid_params", "a new document needs a title");
  const id = input.idArg !== undefined && ID_PATTERN.test(input.idArg) && resolveRef(documents, input.idArg).status === "none"
    ? input.idArg
    : newId();
  const created = await session.create({
    id,
    kind: "page",
    parent,
    position: nextPosition(documents, parent),
    key: randomUUID(),
    title,
    ...(input.body === undefined ? {} : { body: resolveWikiLinks(input.body, linkTargets(documents)) }),
    ...(input.props === undefined ? {} : { props: input.props }),
  });
  return created.id;
}

async function updateDocument(
  session: DocumentsMcpSession,
  documents: readonly McpDocument[],
  existing: McpDocument,
  input: {
    readonly titleArg: string | undefined;
    readonly body: string | undefined;
    readonly props: Record<string, unknown> | undefined;
    readonly parentSet: boolean;
    readonly parentId: string | null;
  },
): Promise<string> {
  const targets = linkTargets(documents);
  await changeDoc(session, existing.id, (doc) => {
    if (input.titleArg !== undefined) applyTextDiff(doc.getText("title"), input.titleArg);
    if (input.body !== undefined) applyTextDiff(doc.getText("body"), resolveWikiLinks(input.body, targets));
    if (input.props !== undefined) mergeProps(doc, input.props);
  });
  if (input.parentSet && input.parentId !== existing.parent) {
    const fresh = await session.documents();
    await session.move(existing.id, input.parentId, nextPosition(fresh, input.parentId));
  }
  return existing.id;
}

async function changeDoc(session: DocumentsMcpSession, id: string, change: (doc: Y.Doc) => void): Promise<void> {
  const doc = await session.sync(id);
  const before = Y.encodeStateVector(doc);
  change(doc);
  const update = Y.encodeStateAsUpdate(doc, before);
  if (update.byteLength > 0) await session.push(id, update);
}

async function readOne(session: DocumentsMcpSession, documents: readonly McpDocument[], id: string): Promise<unknown> {
  const doc = await session.sync(id);
  const body = doc.getText("body").toJSON();
  const props = yToJson(doc.getMap("props"));
  const title = doc.getText("title").toJSON();
  const links = linksIn(body, linkTargets(documents)).links.map((link) => ({
    kind: link.kind,
    toDocument: link.toDocument,
    targetText: link.targetText,
  }));
  const backlinks = await session.backlinks(id);
  return {
    id,
    title,
    path: pathOf(documents, id),
    props,
    body,
    links,
    backlinkCount: backlinks.links.length,
  };
}

function refuseWrite(session: DocumentsMcpSession): void {
  if (!session.canWrite) throw new MethodError("forbidden", READ_ONLY);
  const refusal = session.refusal();
  if (refusal !== null) throw new MethodError("unavailable", refusal);
}

function requireOne(documents: readonly McpDocument[], ref: string): McpDocument {
  const found = resolveRef(documents, ref);
  if (found.status === "none") throw new MethodError("not_found", `no document ${ref}`);
  if (found.status === "many") throw new MethodError("conflict", "the path matches more than one document");
  const document = documentById(documents, found.document.id);
  if (document === null) throw new MethodError("not_found", `no document ${ref}`);
  return document;
}

function documentById(documents: readonly McpDocument[], id: string): McpDocument | null {
  return documents.find((document) => document.id === id) ?? null;
}

function candidate(documents: readonly PathDocument[], document: PathDocument): { readonly id: string; readonly title: string; readonly path: string } {
  return { id: document.id, title: document.title, path: pathOf(documents, document.id) };
}

function linkTargets(documents: readonly McpDocument[]): LinkTarget[] {
  return documents
    .filter((document) => document.trashedAt === null)
    .map((document) => ({ id: document.id, title: document.title, aliases: aliasesOf(document.props) }));
}

function mergeProps(doc: Y.Doc, props: Record<string, unknown>): void {
  const map = doc.getMap("props");
  const current = yToJson(map);
  const base: Record<string, unknown> = isPlainObject(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(props)) base[key] = value;
  replaceProps(map, base);
}

function nextPosition(documents: readonly McpDocument[], parent: string | null): string {
  const siblings = documents.filter((document) => document.parent === parent && document.trashedAt === null);
  siblings.sort((left, right) => comparePosition(left, right));
  const last = siblings.at(-1);
  return last === undefined ? "a0" : `${last.position}0`;
}

function comparePosition(left: McpDocument, right: McpDocument): number {
  if (left.position < right.position) return -1;
  if (left.position > right.position) return 1;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

function inboxEntry(date: string, text: string, title: string | undefined): string {
  const lines = [`## ${date}`];
  if (title !== undefined && title.length > 0) {
    lines.push("", `### ${title}`);
  }
  lines.push("", text);
  return lines.join("\n");
}

function countOf(body: string, needle: string): number {
  let count = 0;
  let from = 0;
  while (from <= body.length) {
    const at = body.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
  return count;
}

function newId(): string {
  return `n${randomBytes(8).toString("hex")}`;
}

function propsOf(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) throw new MethodError("invalid_params", "props must be an object");
  return value;
}

function parseFilters(value: unknown): Params<"collection.query">["filters"] {
  if (value === undefined) return undefined;
  const parsed = parse(array(collectionFilter, { max: 20 }), value);
  if (!parsed.ok) throw new MethodError("invalid_params", "filters are invalid");
  return parsed.value;
}

function parseSorts(value: unknown): Params<"collection.query">["sorts"] {
  if (value === undefined) return undefined;
  const parsed = parse(array(collectionSort, { max: 8 }), value);
  if (!parsed.ok) throw new MethodError("invalid_params", "sorts are invalid");
  return parsed.value;
}

function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new MethodError("invalid_params", `${name} must be a string`);
  return value;
}

function requiredString(value: unknown, name: string): string {
  const found = optionalString(value, name);
  if (found === undefined) throw new MethodError("invalid_params", `${name} is required`);
  return found;
}

function boundedInt(value: unknown, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new MethodError("invalid_params", `limit must be an integer from ${String(min)} to ${String(max)}`);
  }
  return value;
}

function tool(
  server: McpServer,
  name: string,
  title: string,
  description: string,
  schema: JsonSchemaType,
  run: (args: Args) => Promise<unknown>,
): void {
  server.registerTool(name, { title, description, inputSchema: fromJsonSchema(schema) }, (args: unknown) =>
    runTool(() => run(asArgs(args))),
  );
}

function asArgs(value: unknown): Args {
  return isPlainObject(value) ? value : {};
}

async function runTool(work: () => Promise<unknown>): Promise<{ content: [{ type: "text"; text: string }]; isError?: true }> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await work()) }] };
  } catch (error) {
    const message = error instanceof MethodError || error instanceof DaemonError ? error.message : "the tool failed";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

const searchSchema = {
  type: "object",
  properties: {
    query: { type: "string", minLength: 1, maxLength: 1000 },
    limit: { type: "integer", minimum: 1, maximum: 20 },
    collection: { type: "string", minLength: 1, maxLength: 100_000 },
  },
  required: ["query"],
  additionalProperties: false,
} as unknown as JsonSchemaType;

const readSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 100_000 },
    path: { type: "string", minLength: 1, maxLength: 100_000 },
  },
  additionalProperties: false,
} as unknown as JsonSchemaType;

const listSchema = {
  type: "object",
  properties: {
    path: { type: "string", minLength: 1, maxLength: 100_000 },
    parent: { type: "string", minLength: 1, maxLength: 100_000 },
    collection: { type: "string", minLength: 1, maxLength: 100_000 },
    filters: { type: "array", items: { type: "object" } },
    sorts: { type: "array", items: { type: "object" } },
    limit: { type: "integer", minimum: 1, maximum: 10_000 },
    cursor: { type: "string", minLength: 1, maxLength: 8000 },
  },
  additionalProperties: false,
} as unknown as JsonSchemaType;

const writeSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 100_000 },
    path: { type: "string", minLength: 1, maxLength: 100_000 },
    title: { type: "string", maxLength: 10_000 },
    parent: { type: "string", minLength: 1, maxLength: 100_000 },
    body: { type: "string" },
    props: { type: "object" },
  },
  additionalProperties: false,
} as unknown as JsonSchemaType;

const editSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 128 },
    old_text: { type: "string", minLength: 1 },
    new_text: { type: "string" },
  },
  required: ["id", "old_text", "new_text"],
  additionalProperties: false,
} as unknown as JsonSchemaType;

const inboxSchema = {
  type: "object",
  properties: {
    text: { type: "string", minLength: 1 },
    title: { type: "string", maxLength: 10_000 },
  },
  required: ["text"],
  additionalProperties: false,
} as unknown as JsonSchemaType;
