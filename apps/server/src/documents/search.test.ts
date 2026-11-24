import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { Hub } from "../protocol/hub.js";
import { decodeBase64Url, encodeBase64Url } from "./bytes.js";
import { backlinksFor, searchDocuments } from "./search.js";
import { closeDocumentStore, documentStore } from "./store.js";

const local = { kind: "local" as const };
const databases: DatabaseSync[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) {
    closeDocumentStore(db);
    db.close();
  }
  vi.useRealTimers();
  removeTempDirs();
});

describe("document search", () => {
  it("finds the three Korean cases and a two-character word", () => {
    const { db, store } = openWorld();
    store.create(page("launch", "k-launch", { title: "Launch", body: "출시 일정을 적는다" }), local);
    store.create(page("exact", "k-exact", { title: "Exact", body: "일정을" }), local);
    store.create(page("other", "k-other", { title: "Other", body: "다른 일정" }), local);
    store.create(page("middle", "k-middle", { title: "Middle", body: "이 노트는 가운데" }), local);

    expect(ids(db, "출시 일정")).toEqual(["launch"]);
    expect(ids(db, "일정을").sort()).toEqual(["exact", "launch"]);
    expect(ids(db, "출시")).toEqual(["launch"]);
    expect(ids(db, "노트")).toEqual(["middle"]);
  });

  it("ranks a title above a newer body, and a newer title above an older title", () => {
    const { db, clock, store } = openWorld();
    clock.at = new Date("2026-01-02T00:00:00.000Z");
    store.create(page("older", "k-older", { title: "Needle document", body: "quiet" }), local);
    clock.at = new Date("2026-01-03T00:00:00.000Z");
    store.create(page("newer", "k-newer", { title: "Other", body: "Needle document" }), local);
    expect(ids(db, "Needle")).toEqual(["older", "newer"]);

    clock.at = new Date("2026-01-04T00:00:00.000Z");
    store.create(page("fresh", "k-fresh", { title: "Needle fresh", body: "quiet" }), local);
    expect(ids(db, "Needle", 2)).toEqual(["fresh", "older"]);
  });

  it("limits the search to a subtree and skips a trashed document", () => {
    const { db, store } = openWorld();
    store.create(page("root", "k-root", { title: "Root box" }), local);
    store.create(page("child", "k-child", { title: "Child box", parent: "root" }), local);
    store.create(page("other", "k-other", { title: "Other box" }), local);
    store.create(page("gone", "k-gone", { title: "Gone box", body: "secretword" }), local);
    db.prepare("UPDATE documents SET trashed_at = ? WHERE id = ?").run("2026-01-02T00:00:00.000Z", "gone");

    expect(ids(db, "box", undefined, "root").sort()).toEqual(["child", "root"]);
    expect(searchDocuments(db, { query: "Child" }).documents[0]?.path).toBe("Root box");
    expect(ids(db, "secretword")).toEqual([]);
    expect(() => searchDocuments(db, { query: "box", within: "missing" })).toThrow(MethodError);
    expect(searchDocuments(db, { query: "   " }).documents).toEqual([]);
  });

  it("drops the old words from the index after a push", () => {
    vi.useFakeTimers();
    const { db, store } = openWorld();
    store.create(page("document-1", "k-1", { title: "Document", body: "oldwordxx stays" }), local);
    expect(ids(db, "oldwordxx")).toEqual(["document-1"]);
    pushBody(store, "document-1", "newwordxx stays", "k-push");
    vi.advanceTimersByTime(1000);
    expect(ids(db, "oldwordxx")).toEqual([]);
    expect(ids(db, "newwordxx")).toEqual(["document-1"]);
    const found = searchDocuments(db, { query: "newwordxx" }).documents[0];
    expect(found?.snippet).toContain("«newwordxx»");
  });

  it("returns the line around a backlink", () => {
    const { db, store } = openWorld();
    store.create(page("plan", "k-plan", { title: "Plan" }), local);
    store.create(page("source", "k-source", { title: "Source", body: "intro\nsee [Plan](maru://document/plan) today\nout" }), local);
    expect(backlinksFor(db, "plan").links).toEqual([
      { id: "source", title: "Source", kind: "link", snippet: "see [Plan](maru://document/plan) today" },
    ]);
    expect(() => backlinksFor(db, "missing")).toThrow(MethodError);
  });
});

function ids(db: DatabaseSync, query: string, limit?: number, within?: string): string[] {
  return searchDocuments(db, {
    query,
    ...(limit === undefined ? {} : { limit }),
    ...(within === undefined ? {} : { within }),
  }).documents.map((document) => document.id);
}

function openWorld() {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  const clock = { at: new Date("2026-01-02T03:04:05.000Z") };
  const store = documentStore(db, () => clock.at, new Hub(db));
  return { db, clock, store };
}

function page(
  id: string,
  key: string,
  extra: { title?: string; body?: string; parent?: string } = {},
) {
  return {
    id,
    kind: "page" as const,
    parent: extra.parent ?? null,
    position: "a0",
    key,
    ...(extra.title === undefined ? {} : { title: extra.title }),
    ...(extra.body === undefined ? {} : { body: extra.body }),
  };
}

function pushBody(store: ReturnType<typeof documentStore>, id: string, body: string, key: string): void {
  const doc = new Y.Doc({ gc: true });
  const result = store.sync({ documents: [{ id, stateVector: encodeBase64Url(Y.encodeStateVector(doc)) }] });
  const entry = result.documents[0];
  if (entry === undefined) throw new Error("sync returned nothing");
  Y.applyUpdate(doc, decodeBase64Url(entry.update));
  const prior = Y.encodeStateVector(doc);
  const textNode = doc.getText("body");
  textNode.delete(0, textNode.length);
  textNode.insert(0, body);
  store.push({ id, update: encodeBase64Url(Y.encodeStateAsUpdate(doc, prior)), key }, local);
}
