import { randomUUID } from "node:crypto";
import type { Params, Result } from "@chaeyn/maru-protocol";
import * as Y from "yjs";
import { writeAudit } from "../../approvals/audit.js";
import { callMethod } from "../../cli/client.js";
import { decodeBase64Url, encodeBase64Url } from "../bytes.js";
import { queryCollection } from "../collections.js";
import { MethodError } from "../../protocol/errors.js";
import type { Services } from "../../protocol/dispatch.js";
import { backlinksFor, searchDocuments } from "../search.js";
import { documentStore } from "../store.js";
import type { PathDocument } from "./paths.js";

/** Author stored on a revision written through `maru mcp`. */
export const DOCUMENTS_CONNECTOR_AUTHOR = "documents connector";

export interface McpDocument extends PathDocument {
  readonly position: string;
  readonly kind: "page" | "collection";
  readonly props: unknown;
  readonly updated: string;
}

/** The six tools talk to this. HTTP uses the document store; stdio uses the socket. */
export interface DocumentsMcpSession {
  readonly canWrite: boolean;
  readonly author: string;
  now(): string;
  /** Set while the main device is moving. Writes through the store skip the protocol gate. */
  refusal(): string | null;
  documents(): Promise<readonly McpDocument[]>;
  search(query: string, limit: number, within?: string): Promise<Result<"document.search">>;
  backlinks(id: string): Promise<Result<"document.backlinks">>;
  query(params: Params<"collection.query">): Promise<Result<"collection.query">>;
  create(params: Params<"document.create">): Promise<McpDocument>;
  sync(id: string): Promise<Y.Doc>;
  /** An empty update is not pushed. Yjs encodes "nothing changed" as bytes. */
  push(id: string, update: Uint8Array): Promise<void>;
  move(id: string, parent: string | null, position: string): Promise<void>;
  audit(documentId: string): Promise<void>;
}

const local = { kind: "local" as const };

export function httpDocumentsSession(
  services: Services,
  auth: { readonly name: string; readonly scope: "read" | "write" },
): DocumentsMcpSession {
  const store = (): ReturnType<typeof documentStore> => documentStore(services.db, services.now, services.hub);
  return {
    canWrite: auth.scope === "write",
    author: auth.name,
    now: () => services.now().toISOString(),
    refusal: () => services.move.refusal(),
    documents: () => Promise.resolve(store().list().documents.map((document) => toMcp(document))),
    search: (query, limit, within) =>
      Promise.resolve(searchDocuments(services.db, { query, limit, ...(within === undefined ? {} : { within }) })),
    backlinks: (id) => Promise.resolve(backlinksFor(services.db, id)),
    query: (params) => Promise.resolve(queryCollection(services.db, params)),
    create: (params) => {
      const created = store().create(params, local);
      services.hub.flush();
      return Promise.resolve(toMcp(created));
    },
    sync: (id) => Promise.resolve(docFromSync(store().sync({ documents: [{ id, stateVector: "" }] }), id)),
    push: (id, update) => {
      if (update.byteLength === 0) return Promise.resolve();
      store().push({ id, update: encodeBase64Url(update), key: randomUUID(), author: auth.name }, local);
      services.hub.flush();
      return Promise.resolve();
    },
    move: (id, parent, position) => {
      store().move({ id, parent, position, key: randomUUID() }, local);
      services.hub.flush();
      return Promise.resolve();
    },
    audit: (documentId) => {
      writeAudit(services.db, services.now().toISOString(), auth.name, "mcp.write", documentId);
      return Promise.resolve();
    },
  };
}

export function socketDocumentsSession(socketPath: string, env?: NodeJS.ProcessEnv): DocumentsMcpSession {
  return {
    canWrite: true,
    author: DOCUMENTS_CONNECTOR_AUTHOR,
    now: () => new Date().toISOString(),
    refusal: () => null,
    documents: async () => (await callMethod(socketPath, "document.list", {}, undefined, env)).documents.map((document) => toMcp(document)),
    search: (query, limit, within) =>
      callMethod(socketPath, "document.search", { query, limit, ...(within === undefined ? {} : { within }) }, undefined, env),
    backlinks: (id) => callMethod(socketPath, "document.backlinks", { id }, undefined, env),
    query: (params) => callMethod(socketPath, "collection.query", params, undefined, env),
    create: async (params) => toMcp(await callMethod(socketPath, "document.create", params, undefined, env)),
    sync: async (id) => docFromSync(await callMethod(socketPath, "document.sync", { documents: [{ id, stateVector: "" }] }, undefined, env), id),
    push: async (id, update) => {
      if (update.byteLength === 0) return;
      await callMethod(
        socketPath,
        "document.push",
        { id, update: encodeBase64Url(update), key: randomUUID(), author: DOCUMENTS_CONNECTOR_AUTHOR },
        undefined,
        env,
      );
    },
    move: async (id, parent, position) => {
      await callMethod(socketPath, "document.move", { id, parent, position, key: randomUUID() }, undefined, env);
    },
    audit: () => Promise.resolve(),
  };
}

function toMcp(document: {
  readonly id: string;
  readonly title: string;
  readonly parent: string | null;
  readonly position: string;
  readonly kind: "page" | "collection";
  readonly props: unknown;
  readonly updated: string;
  readonly trashedAt: string | null;
}): McpDocument {
  return {
    id: document.id,
    title: document.title,
    parent: document.parent,
    position: document.position,
    kind: document.kind,
    props: document.props,
    updated: document.updated,
    trashedAt: document.trashedAt,
  };
}

function docFromSync(result: Result<"document.sync">, id: string): Y.Doc {
  const entry = result.documents[0];
  if (entry === undefined) throw new MethodError("not_found", `no document ${id}`);
  const doc = new Y.Doc({ gc: true });
  try {
    Y.applyUpdate(doc, decodeBase64Url(entry.update));
  } catch (error) {
    throw new MethodError("invalid_params", "the document document could not be read", { cause: error });
  }
  return doc;
}
