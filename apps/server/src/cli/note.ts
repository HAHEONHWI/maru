import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { UsageError } from "../daemon/errors.js";
import { decodeBase64Url, encodeBase64Url } from "../notes/bytes.js";
import { aliasesOf, resolveWikiLinks } from "../notes/links.js";
import { applyTextDiff } from "../notes/text-diff.js";
import { callMethod } from "./client.js";

export type NoteArgs =
  | { readonly action: "ls" }
  | {
      readonly action: "new";
      readonly title?: string;
      readonly body?: string;
      readonly parent?: string;
      readonly kind: "page" | "collection";
    }
  | { readonly action: "cat"; readonly id: string }
  | { readonly action: "write"; readonly id: string; readonly body: string }
  | { readonly action: "search"; readonly query: string; readonly limit?: number; readonly within?: string }
  | { readonly action: "backlinks"; readonly id: string };

export const NOTE_USAGE = `  note ls                              list notes
  note new [--title <text>] [--body <text>] [--parent <id>] [--kind page|collection]
                                       create a note
  note cat <id>                        print a note body
  note write <id> --body <text>        replace a note body
  note search [--limit <n>] [--within <id>] <query>
                                       find notes
  note backlinks <id>                  list notes that link here
`;

const NEW_USAGE = "usage: maru note new [--title <text>] [--body <text>] [--parent <id>] [--kind page|collection]";
const CAT_USAGE = "usage: maru note cat <id>";
const WRITE_USAGE = "usage: maru note write <id> --body <text>";
const SEARCH_USAGE = "usage: maru note search [--limit <n>] [--within <id>] <query>";
const BACKLINKS_USAGE = "usage: maru note backlinks <id>";

interface Placed {
  readonly parent: string | null;
  readonly position: string;
}

/** The next sibling position. The first sibling is `a0`; each later one appends `0`. */
export function nextPosition(notes: readonly { readonly parent: string | null; readonly position: string }[], parent: string | null): string {
  const siblings = notes.filter((note) => note.parent === parent);
  siblings.sort((left, right) => {
    if (left.position < right.position) return -1;
    if (left.position > right.position) return 1;
    return 0;
  });
  const last = siblings.at(-1);
  return last === undefined ? "a0" : `${last.position}0`;
}

export function parseNoteArgs(argv: readonly string[]): NoteArgs {
  const [action, ...rest] = argv;
  if (action === "ls") {
    if (rest.length > 0) throw new UsageError("note ls takes no arguments");
    return { action };
  }
  if (action === "new") return { action, ...parseNew(rest) };
  if (action === "cat") return { action, id: oneId(rest, CAT_USAGE) };
  if (action === "write") return parseWrite(rest);
  if (action === "search") return parseSearch(rest);
  if (action === "backlinks") return { action, id: oneId(rest, BACKLINKS_USAGE) };
  throw new UsageError("usage: maru note ls | new | cat | write | search | backlinks");
}

export async function runNote(args: NoteArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (args.action === "ls") {
    const listed = await callMethod(socketPath, "note.list", {}, undefined, env);
    if (listed.notes.length === 0) return "no notes\n";
    return listed.notes.map((note) => `${note.id} ${note.title}\n`).join("");
  }
  if (args.action === "new") {
    const listed = await callMethod(socketPath, "note.list", {}, undefined, env);
    const placed = place(listed.notes, args.parent);
    const created = await callMethod(
      socketPath,
      "note.create",
      {
        id: randomUUID(),
        kind: args.kind,
        parent: placed.parent,
        position: placed.position,
        key: randomUUID(),
        ...(args.title === undefined ? {} : { title: args.title }),
        ...(args.body === undefined ? {} : { body: args.body }),
      },
      undefined,
      env,
    );
    return `created ${created.id}\n`;
  }
  if (args.action === "cat") return readBody(socketPath, args.id, env);
  if (args.action === "search") return runSearch(socketPath, args, env);
  if (args.action === "backlinks") {
    const listed = await callMethod(socketPath, "note.backlinks", { id: args.id }, undefined, env);
    return formatBacklinks(listed.links);
  }
  return writeBody(socketPath, args, env);
}

async function writeBody(
  socketPath: string,
  args: { readonly id: string; readonly body: string },
  env: NodeJS.ProcessEnv | undefined,
): Promise<string> {
  const listed = await callMethod(socketPath, "note.list", {}, undefined, env);
  const body = resolveWikiLinks(
    args.body,
    listed.notes.map((note) => ({ id: note.id, title: note.title, aliases: aliasesOf(note.props) })),
  );
  const doc = await pullDoc(socketPath, args.id, env);
  const text = doc.getText("body");
  // Yjs encodes "nothing changed" as bytes, so an equal body must not be pushed.
  if (text.toJSON() !== body) {
    const before = Y.encodeStateVector(doc);
    applyTextDiff(text, body);
    const update = Y.encodeStateAsUpdate(doc, before);
    if (update.byteLength > 0) {
      await callMethod(
        socketPath,
        "note.push",
        { id: args.id, update: encodeBase64Url(update), key: randomUUID() },
        undefined,
        env,
      );
    }
  }
  return `wrote ${args.id}\n`;
}

async function runSearch(
  socketPath: string,
  args: { readonly query: string; readonly limit?: number; readonly within?: string },
  env: NodeJS.ProcessEnv | undefined,
): Promise<string> {
  const started = performance.now();
  const found = await callMethod(
    socketPath,
    "note.search",
    {
      query: args.query,
      ...(args.limit === undefined ? {} : { limit: args.limit }),
      ...(args.within === undefined ? {} : { within: args.within }),
    },
    undefined,
    env,
  );
  const elapsed = Math.round(performance.now() - started);
  return formatSearch(found.notes, elapsed);
}

function formatSearch(
  notes: readonly { readonly id: string; readonly title: string; readonly path: string; readonly snippet: string }[],
  elapsed: number,
): string {
  const lines = notes.length === 0 ? "no matches\n" : notes.map((note) => formatHit(note)).join("");
  return `${lines}in ${String(elapsed)} ms\n`;
}

function formatHit(note: { readonly id: string; readonly title: string; readonly path: string; readonly snippet: string }): string {
  const place = note.path.length === 0 ? "" : `  ${note.path}\n`;
  return `${note.id} ${note.title}\n${place}  ${note.snippet}\n`;
}

function formatBacklinks(links: readonly { readonly id: string; readonly title: string; readonly snippet: string }[]): string {
  if (links.length === 0) return "no backlinks\n";
  return links.map((link) => `${link.id} ${link.title}\n  ${link.snippet}\n`).join("");
}

function place(notes: readonly { readonly parent: string | null; readonly position: string }[], parent: string | undefined): Placed {
  const resolved = parent ?? null;
  return { parent: resolved, position: nextPosition(notes, resolved) };
}

async function readBody(socketPath: string, id: string, env: NodeJS.ProcessEnv | undefined): Promise<string> {
  const doc = await pullDoc(socketPath, id, env);
  return doc.getText("body").toJSON();
}

async function pullDoc(socketPath: string, id: string, env: NodeJS.ProcessEnv | undefined): Promise<Y.Doc> {
  const doc = new Y.Doc({ gc: true });
  const synced = await callMethod(
    socketPath,
    "note.sync",
    { notes: [{ id, stateVector: encodeBase64Url(Y.encodeStateVector(doc)) }] },
    undefined,
    env,
  );
  const entry = synced.notes[0];
  if (entry === undefined || entry.id !== id) throw new Error("note sync returned nothing");
  Y.applyUpdate(doc, decodeBase64Url(entry.update));
  return doc;
}

function parseNew(argv: readonly string[]): { title?: string; body?: string; parent?: string; kind: "page" | "collection" } {
  let title: string | undefined;
  let body: string | undefined;
  let parent: string | undefined;
  let kind: "page" | "collection" = "page";
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (isFlag(token, "--title")) {
      if (title !== undefined) throw new UsageError("--title was given twice");
      const read = readFlag(argv, index, "--title", NEW_USAGE, true);
      title = read.value;
      index = read.next;
      continue;
    }
    if (isFlag(token, "--body")) {
      if (body !== undefined) throw new UsageError("--body was given twice");
      const read = readFlag(argv, index, "--body", NEW_USAGE, true);
      body = read.value;
      index = read.next;
      continue;
    }
    if (isFlag(token, "--parent")) {
      if (parent !== undefined) throw new UsageError("--parent was given twice");
      const read = readFlag(argv, index, "--parent", NEW_USAGE, false);
      if (read.value.length === 0) throw new UsageError(NEW_USAGE);
      parent = read.value;
      index = read.next;
      continue;
    }
    if (isFlag(token, "--kind")) {
      const read = readFlag(argv, index, "--kind", NEW_USAGE, false);
      if (read.value !== "page" && read.value !== "collection") throw new UsageError(NEW_USAGE);
      kind = read.value;
      index = read.next;
      continue;
    }
    throw new UsageError(token.startsWith("-") ? `unknown option ${token}` : NEW_USAGE);
  }
  return {
    kind,
    ...(title === undefined ? {} : { title }),
    ...(body === undefined ? {} : { body }),
    ...(parent === undefined ? {} : { parent }),
  };
}

function parseSearch(argv: readonly string[]): { action: "search"; query: string; limit?: number; within?: string } {
  let limit: number | undefined;
  let within: string | undefined;
  const words: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (isFlag(token, "--limit")) {
      if (limit !== undefined) throw new UsageError("--limit was given twice");
      const read = readFlag(argv, index, "--limit", SEARCH_USAGE, false);
      if (!/^[0-9]+$/u.test(read.value)) throw new UsageError(SEARCH_USAGE);
      const parsed = Number(read.value);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) throw new UsageError(SEARCH_USAGE);
      limit = parsed;
      index = read.next;
      continue;
    }
    if (isFlag(token, "--within")) {
      if (within !== undefined) throw new UsageError("--within was given twice");
      const read = readFlag(argv, index, "--within", SEARCH_USAGE, false);
      if (read.value.length === 0) throw new UsageError(SEARCH_USAGE);
      within = read.value;
      index = read.next;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    words.push(token);
  }
  const query = words.join(" ");
  if (query.length === 0 || query.length > 1000) throw new UsageError(SEARCH_USAGE);
  return {
    action: "search",
    query,
    ...(limit === undefined ? {} : { limit }),
    ...(within === undefined ? {} : { within }),
  };
}

function parseWrite(argv: readonly string[]): { action: "write"; id: string; body: string } {
  let id: string | undefined;
  let body: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (isFlag(token, "--body")) {
      if (body !== undefined) throw new UsageError("--body was given twice");
      const read = readFlag(argv, index, "--body", WRITE_USAGE, true);
      body = read.value;
      index = read.next;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    if (id !== undefined) throw new UsageError(WRITE_USAGE);
    id = token;
  }
  if (id === undefined || id.length === 0 || body === undefined) throw new UsageError(WRITE_USAGE);
  return { action: "write", id, body };
}

function oneId(argv: readonly string[], usage: string): string {
  const id = argv[0];
  if (id === undefined || id.length === 0 || id.startsWith("-") || argv.length !== 1) throw new UsageError(usage);
  return id;
}

function isFlag(token: string, flag: string): boolean {
  return token === flag || token.startsWith(`${flag}=`);
}

function readFlag(
  argv: readonly string[],
  index: number,
  flag: string,
  usage: string,
  allowDash: boolean,
): { readonly value: string; readonly next: number } {
  const token = argv[index];
  const prefix = `${flag}=`;
  if (token !== undefined && token.startsWith(prefix)) return { value: token.slice(prefix.length), next: index };
  const value = argv[index + 1];
  if (value === undefined || (!allowDash && value.startsWith("-"))) throw new UsageError(usage);
  return { value, next: index + 1 };
}
