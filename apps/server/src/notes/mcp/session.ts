import { randomUUID } from "node:crypto";
import type { Params, Result } from "@chaeyn/maru-protocol";
import * as Y from "yjs";
import { writeAudit } from "../../approvals/audit.js";
import { callMethod } from "../../cli/client.js";
import { decodeBase64Url, encodeBase64Url } from "../bytes.js";
import { queryCollection } from "../collections.js";
import { MethodError } from "../../protocol/errors.js";
import type { Services } from "../../protocol/dispatch.js";
import { backlinksFor, searchNotes } from "../search.js";
import { noteStore } from "../store.js";
import type { PathNote } from "./paths.js";

/** Author stored on a revision written through `maru mcp`. */
export const NOTES_CONNECTOR_AUTHOR = "notes connector";

export interface McpNote extends PathNote {
  readonly position: string;
  readonly kind: "page" | "collection";
  readonly props: unknown;
  readonly updated: string;
}

/** The six tools talk to this. HTTP uses the note store; stdio uses the socket. */
export interface NotesMcpSession {
  readonly canWrite: boolean;
  readonly author: string;
  now(): string;
  /** Set while the main device is moving. Writes through the store skip the protocol gate. */
  refusal(): string | null;
  notes(): Promise<readonly McpNote[]>;
  search(query: string, limit: number, within?: string): Promise<Result<"note.search">>;
  backlinks(id: string): Promise<Result<"note.backlinks">>;
  query(params: Params<"collection.query">): Promise<Result<"collection.query">>;
  create(params: Params<"note.create">): Promise<McpNote>;
  sync(id: string): Promise<Y.Doc>;
  /** An empty update is not pushed. Yjs encodes "nothing changed" as bytes. */
  push(id: string, update: Uint8Array): Promise<void>;
  move(id: string, parent: string | null, position: string): Promise<void>;
  audit(noteId: string): Promise<void>;
}

const local = { kind: "local" as const };

export function httpNotesSession(
  services: Services,
  auth: { readonly name: string; readonly scope: "read" | "write" },
): NotesMcpSession {
  const store = (): ReturnType<typeof noteStore> => noteStore(services.db, services.now, services.hub);
  return {
    canWrite: auth.scope === "write",
    author: auth.name,
    now: () => services.now().toISOString(),
    refusal: () => services.move.refusal(),
    notes: () => Promise.resolve(store().list().notes.map((note) => toMcp(note))),
    search: (query, limit, within) =>
      Promise.resolve(searchNotes(services.db, { query, limit, ...(within === undefined ? {} : { within }) })),
    backlinks: (id) => Promise.resolve(backlinksFor(services.db, id)),
    query: (params) => Promise.resolve(queryCollection(services.db, params)),
    create: (params) => {
      const created = store().create(params, local);
      services.hub.flush();
      return Promise.resolve(toMcp(created));
    },
    sync: (id) => Promise.resolve(docFromSync(store().sync({ notes: [{ id, stateVector: "" }] }), id)),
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
    audit: (noteId) => {
      writeAudit(services.db, services.now().toISOString(), auth.name, "mcp.write", noteId);
      return Promise.resolve();
    },
  };
}

export function socketNotesSession(socketPath: string, env?: NodeJS.ProcessEnv): NotesMcpSession {
  return {
    canWrite: true,
    author: NOTES_CONNECTOR_AUTHOR,
    now: () => new Date().toISOString(),
    refusal: () => null,
    notes: async () => (await callMethod(socketPath, "note.list", {}, undefined, env)).notes.map((note) => toMcp(note)),
    search: (query, limit, within) =>
      callMethod(socketPath, "note.search", { query, limit, ...(within === undefined ? {} : { within }) }, undefined, env),
    backlinks: (id) => callMethod(socketPath, "note.backlinks", { id }, undefined, env),
    query: (params) => callMethod(socketPath, "collection.query", params, undefined, env),
    create: async (params) => toMcp(await callMethod(socketPath, "note.create", params, undefined, env)),
    sync: async (id) => docFromSync(await callMethod(socketPath, "note.sync", { notes: [{ id, stateVector: "" }] }, undefined, env), id),
    push: async (id, update) => {
      if (update.byteLength === 0) return;
      await callMethod(
        socketPath,
        "note.push",
        { id, update: encodeBase64Url(update), key: randomUUID(), author: NOTES_CONNECTOR_AUTHOR },
        undefined,
        env,
      );
    },
    move: async (id, parent, position) => {
      await callMethod(socketPath, "note.move", { id, parent, position, key: randomUUID() }, undefined, env);
    },
    audit: () => Promise.resolve(),
  };
}

function toMcp(note: {
  readonly id: string;
  readonly title: string;
  readonly parent: string | null;
  readonly position: string;
  readonly kind: "page" | "collection";
  readonly props: unknown;
  readonly updated: string;
  readonly trashedAt: string | null;
}): McpNote {
  return {
    id: note.id,
    title: note.title,
    parent: note.parent,
    position: note.position,
    kind: note.kind,
    props: note.props,
    updated: note.updated,
    trashedAt: note.trashedAt,
  };
}

function docFromSync(result: Result<"note.sync">, id: string): Y.Doc {
  const entry = result.notes[0];
  if (entry === undefined) throw new MethodError("not_found", `no note ${id}`);
  const doc = new Y.Doc({ gc: true });
  try {
    Y.applyUpdate(doc, decodeBase64Url(entry.update));
  } catch (error) {
    throw new MethodError("invalid_params", "the note document could not be read", { cause: error });
  }
  return doc;
}
