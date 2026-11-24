import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { migrate, openDatabase, withTransaction } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { Hub } from "../protocol/hub.js";
import { decodeBase64Url, encodeBase64Url } from "./bytes.js";
import { queryCollection } from "./collections.js";
import { replaceJsonArray, replaceProps } from "./derive-props.js";
import { readDocumentRow } from "./record.js";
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

function openWorld() {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  const clock = { at: new Date("2026-01-02T03:04:05.000Z") };
  const hub = new Hub(db);
  const store = documentStore(db, () => clock.at, hub);
  return { db, clock, hub, store };
}

function refusal(run: () => void): string {
  try {
    run();
  } catch (error) {
    if (error instanceof MethodError) return `${error.code} ${error.message}`;
    throw error;
  }
  return "";
}

function pushProps(store: ReturnType<typeof documentStore>, id: string, props: Record<string, unknown>, key: string): void {
  const doc = new Y.Doc({ gc: true });
  const synced = store.sync({ documents: [{ id, stateVector: encodeBase64Url(Y.encodeStateVector(doc)) }] });
  const entry = synced.documents[0];
  if (entry === undefined) throw new Error("sync returned nothing");
  Y.applyUpdate(doc, decodeBase64Url(entry.update));
  const before = Y.encodeStateVector(doc);
  replaceProps(doc.getMap("props"), props);
  store.push({ id, update: encodeBase64Url(Y.encodeStateAsUpdate(doc, before)), key }, local);
}

const schema = {
  label: { type: "text", name: "Label" },
  rating: { type: "number", name: "Rating", format: "0.0" },
  status: {
    type: "select",
    name: "Status",
    options: [
      { id: "open", name: "Open", color: "blue" },
      { id: "done", name: "Done", color: "green" },
    ],
  },
  tags: {
    type: "multi_select",
    name: "Tags",
    options: [
      { id: "a", name: "A", color: "red" },
      { id: "b", name: "B", color: "yellow", group: "g" },
    ],
  },
  when: { type: "date", name: "When" },
  done: { type: "checkbox", name: "Done" },
  site: { type: "url", name: "Site" },
  mail: { type: "email", name: "Email" },
  phone: { type: "phone", name: "Phone" },
  files: { type: "files", name: "Files" },
  score: { type: "snapshot", name: "Score", origin: "formula" },
  made: { type: "created", name: "Made" },
  changed: { type: "updated", name: "Changed" },
};

describe("collections", () => {
  it("stores, derives, filters, and sorts each property type", () => {
    const { db, clock, store } = openWorld();
    store.create({ id: "col", kind: "collection", parent: null, position: "a0", key: "col", title: "Rows", schema }, local);
    const zed = {
      label: "Zed",
      rating: 5,
      status: "open",
      tags: ["a"],
      when: { start: "2026-01-02" },
      done: true,
      site: "https://example.com/a",
      mail: "a@example.com",
      phone: "+1",
      files: ["media-a"],
      score: 10,
      extra: "kept",
    };
    store.create({ id: "zed", kind: "page", parent: "col", position: "a0", key: "zed", title: "Zed", props: zed }, local);
    clock.at = new Date("2026-01-03T03:04:05.000Z");
    store.create(
      {
        id: "amy",
        kind: "page",
        parent: "col",
        position: "a1",
        key: "amy",
        title: "Amy",
        props: {
          label: "Amy",
          rating: 1,
          status: "done",
          tags: ["b"],
          when: { start: "2026-02-01" },
          done: false,
          site: "https://example.com/b",
          mail: "b@example.com",
          phone: "+2",
          files: ["media-b"],
          score: 2,
        },
      },
      local,
    );
    clock.at = new Date("2026-01-04T03:04:05.000Z");
    store.create({ id: "mid", kind: "page", parent: "col", position: "a2", key: "mid", title: "Mid", props: { status: 12, rating: 9 } }, local);

    const listed = store.list().documents;
    const zedProps = listed.find((document) => document.id === "zed")?.props;
    expect(zedProps).toMatchObject({
      label: "Zed",
      rating: 5,
      status: "open",
      tags: ["a"],
      when: { start: "2026-01-02" },
      done: true,
      extra: "kept",
      score: { readOnly: true, origin: "formula", value: 10 },
    });
    expect(zedProps).not.toHaveProperty("made");
    expect(listed.find((document) => document.id === "mid")?.props).toMatchObject({
      status: { invalid: true, value: 12 },
      rating: 9,
    });

    const ids = (
      filters: {
        property: string;
        operator: "eq" | "ne" | "gt" | "gte" | "contains" | "is_empty";
        value?: unknown;
      }[] = [],
    ) =>
      queryCollection(db, { id: "col", filters, limit: 10 }).rows.map((row) => row.id);
    expect(ids([{ property: "label", operator: "eq", value: "Zed" }])).toEqual(["zed"]);
    expect(ids([{ property: "label", operator: "ne", value: "Zed" }])).toEqual(["amy", "mid"]);
    expect(ids([{ property: "rating", operator: "gte", value: 5 }])).toEqual(["zed", "mid"]);
    expect(ids([{ property: "status", operator: "eq", value: "open" }])).toEqual(["zed"]);
    expect(ids([{ property: "tags", operator: "contains", value: "a" }])).toEqual(["zed"]);
    expect(ids([{ property: "when", operator: "gte", value: "2026-02-01" }])).toEqual(["amy"]);
    expect(ids([{ property: "done", operator: "eq", value: true }])).toEqual(["zed"]);
    expect(ids([{ property: "site", operator: "contains", value: "example.com/a" }])).toEqual(["zed"]);
    expect(ids([{ property: "mail", operator: "eq", value: "a@example.com" }])).toEqual(["zed"]);
    expect(ids([{ property: "phone", operator: "eq", value: "+1" }])).toEqual(["zed"]);
    expect(ids([{ property: "files", operator: "contains", value: "media-a" }])).toEqual(["zed"]);
    expect(ids([{ property: "score", operator: "gte", value: 10 }])).toEqual(["zed"]);
    expect(ids([{ property: "made", operator: "gt", value: "2026-01-02T03:04:05.000Z" }])).toEqual(["amy", "mid"]);
    expect(ids([{ property: "changed", operator: "gt", value: "2026-01-03T03:04:05.000Z" }])).toEqual(["mid"]);
    expect(ids([{ property: "label", operator: "is_empty" }])).toEqual(["mid"]);

    const order = (property: string, direction: "asc" | "desc") =>
      queryCollection(db, { id: "col", sorts: [{ property, direction }], limit: 10 }).rows.map((row) => row.id);
    expect(order("label", "asc")).toEqual(["amy", "zed", "mid"]);
    expect(order("rating", "desc")).toEqual(["mid", "zed", "amy"]);
    expect(order("status", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("tags", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("when", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("done", "asc")).toEqual(["amy", "zed", "mid"]);
    expect(order("site", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("mail", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("phone", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("files", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("score", "asc")).toEqual(["amy", "zed", "mid"]);
    expect(order("made", "asc")).toEqual(["zed", "amy", "mid"]);
    expect(order("changed", "desc")).toEqual(["mid", "amy", "zed"]);

    db.prepare("UPDATE documents SET views = ? WHERE id = ?").run(
      JSON.stringify([
        {
          id: "board",
          name: "Board",
          type: "board",
          group: "status",
          sorts: [{ property: "label", direction: "asc" }],
        },
      ]),
      "col",
    );
    const board = queryCollection(db, { id: "col", view: "board", limit: 10 });
    expect(board.groups).toEqual([
      { id: "open", name: "Open", rows: ["zed"] },
      { id: "done", name: "Done", rows: ["amy"] },
      { id: null, name: "", rows: ["mid"] },
    ]);
    const resorted = queryCollection(db, {
      id: "col",
      view: "board",
      sorts: [{ property: "rating", direction: "desc" }],
      limit: 10,
    });
    expect(resorted.rows.map((row) => row.id)).toEqual(["mid", "zed", "amy"]);
    expect(resorted.groups?.map((group) => group.name)).toEqual(["Open", "Done", ""]);
    expect(queryCollection(db, { id: "col", limit: 10 }).rows.find((row) => row.id === "zed")?.props).toMatchObject({
      score: { readOnly: true, origin: "formula", value: 10 },
    });

    db.prepare("UPDATE documents SET trashed_at = ? WHERE id = ?").run("2026-01-04T03:04:05.000Z", "amy");
    expect(ids([{ property: "label", operator: "eq", value: "Amy" }])).toEqual([]);
  });

  it("keeps a paired relation in sync from either side", () => {
    vi.useFakeTimers();
    const { store } = openWorld();
    store.create(
      {
        id: "authors",
        kind: "collection",
        parent: null,
        position: "a0",
        key: "authors",
        title: "Authors",
        schema: { books: { type: "relation", name: "Books", collection: "books", paired: "authors", owner: false } },
      },
      local,
    );
    store.create(
      {
        id: "books",
        kind: "collection",
        parent: null,
        position: "a1",
        key: "books",
        title: "Books",
        schema: { authors: { type: "relation", name: "Authors", collection: "authors", paired: "books", owner: true } },
      },
      local,
    );
    const author = store.create(
      { id: "ada", kind: "page", parent: "authors", position: "a0", key: "ada", title: "Ada" },
      local,
    );
    expect(author.props).toEqual({ books: [] });
    const book = store.create(
      {
        id: "dune",
        kind: "page",
        parent: "books",
        position: "a0",
        key: "dune",
        title: "Dune",
        props: { authors: ["ada"] },
      },
      local,
    );
    expect(book.props).toEqual({ authors: ["ada"] });
    expect(store.list().documents.find((document) => document.id === "ada")?.props).toEqual({ books: ["dune"] });

    pushProps(store, "dune", { authors: [] }, "clear-book");
    vi.advanceTimersByTime(1000);
    expect(store.list().documents.find((document) => document.id === "dune")?.props).toEqual({ authors: [] });
    expect(store.list().documents.find((document) => document.id === "ada")?.props).toEqual({ books: [] });

    pushProps(store, "dune", { authors: ["ada"] }, "link-book");
    vi.advanceTimersByTime(1000);
    expect(store.list().documents.find((document) => document.id === "ada")?.props).toEqual({ books: ["dune"] });

    pushProps(store, "ada", { books: [] }, "clear-author");
    vi.advanceTimersByTime(1000);
    expect(store.list().documents.find((document) => document.id === "dune")?.props).toEqual({ authors: [] });
    expect(store.list().documents.find((document) => document.id === "ada")?.props).toEqual({ books: [] });
  });

  it("pages with a position cursor and a sorted cursor", () => {
    const { db, store } = openWorld();
    store.create(
      {
        id: "col",
        kind: "collection",
        parent: null,
        position: "a0",
        key: "col",
        schema: { rating: { type: "number", name: "Rating" } },
      },
      local,
    );
    store.create({ id: "a", kind: "page", parent: "col", position: "a0", key: "a", title: "A", props: { rating: 1 } }, local);
    store.create({ id: "b", kind: "page", parent: "col", position: "a1", key: "b", title: "B", props: { rating: 3 } }, local);
    store.create({ id: "c", kind: "page", parent: "col", position: "a2", key: "c", title: "C" }, local);
    const first = queryCollection(db, { id: "col", limit: 2 });
    expect(first.rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(first.nextCursor).not.toBeNull();
    const cursor = first.nextCursor;
    if (cursor === null) throw new Error("missing cursor");
    const second = queryCollection(db, { id: "col", limit: 2, cursor });
    expect(second.rows.map((row) => row.id)).toEqual(["c"]);
    expect(second.nextCursor).toBeNull();

    const high = queryCollection(db, { id: "col", sorts: [{ property: "rating", direction: "desc" }], limit: 1 });
    expect(high.rows.map((row) => row.id)).toEqual(["b"]);
    const highCursor = high.nextCursor;
    if (highCursor === null) throw new Error("missing cursor");
    const middle = queryCollection(db, { id: "col", sorts: [{ property: "rating", direction: "desc" }], limit: 1, cursor: highCursor });
    expect(middle.rows.map((row) => row.id)).toEqual(["a"]);
    const middleCursor = middle.nextCursor;
    if (middleCursor === null) throw new Error("missing cursor");
    const low = queryCollection(db, { id: "col", sorts: [{ property: "rating", direction: "desc" }], limit: 1, cursor: middleCursor });
    expect(low.rows.map((row) => row.id)).toEqual(["c"]);
    expect(low.nextCursor).toBeNull();
  });

  it("re-derives rows when the collection schema changes", () => {
    vi.useFakeTimers();
    const { db, store } = openWorld();
    store.create(
      {
        id: "col",
        kind: "collection",
        parent: null,
        position: "a0",
        key: "col",
        schema: { rating: { type: "text", name: "Rating" } },
      },
      local,
    );
    store.create({ id: "row", kind: "page", parent: "col", position: "a0", key: "row", props: { rating: "nope" } }, local);
    expect(store.list().documents.find((document) => document.id === "row")?.props).toEqual({ rating: "nope" });
    const doc = new Y.Doc({ gc: true });
    const synced = store.sync({ documents: [{ id: "col", stateVector: encodeBase64Url(Y.encodeStateVector(doc)) }] });
    const entry = synced.documents[0];
    if (entry === undefined) throw new Error("sync returned nothing");
    Y.applyUpdate(doc, decodeBase64Url(entry.update));
    const before = Y.encodeStateVector(doc);
    replaceProps(doc.getMap("schema"), { rating: { type: "number", name: "Rating" } });
    replaceJsonArray(doc.getArray("views"), [{ id: "board", name: "Board", type: "board", group: "rating" }]);
    store.push({ id: "col", update: encodeBase64Url(Y.encodeStateAsUpdate(doc, before)), key: "schema" }, local);
    vi.advanceTimersByTime(1000);
    expect(store.list().documents.find((document) => document.id === "row")?.props).toEqual({ rating: { invalid: true, value: "nope" } });
    const collection = readDocumentRow(db, "col");
    expect(collection?.views).not.toBeNull();
  });

  it("answers two filters and a sort over 3000 rows within 200 ms", () => {
    const db = openDatabase(tempDatabaseFile());
    migrate(db);
    databases.push(db);
    const at = "2026-01-02T03:04:05.000Z";
    const parentSchema = JSON.stringify({
      status: {
        type: "select",
        name: "Status",
        options: [
          { id: "open", name: "Open", color: "blue" },
          { id: "closed", name: "Closed", color: "gray" },
        ],
      },
      rating: { type: "number", name: "Rating" },
    });
    const insert = db.prepare(
      `INSERT INTO documents (
        id, kind, parent, position, title, body, props, "schema", views,
        ystate, update_seq, created, updated, updated_by, trashed_at, derived_at
      ) VALUES (?, ?, ?, ?, ?, '', ?, ?, NULL, ?, 0, ?, ?, 'local', NULL, ?)`,
    );
    withTransaction(db, () => {
      insert.run("col", "collection", null, "a0", "Bench", "{}", parentSchema, new Uint8Array(), at, at, at);
      for (let index = 0; index < 3000; index += 1) {
        const id = `row-${String(index).padStart(4, "0")}`;
        const props = JSON.stringify({ status: index % 2 === 0 ? "open" : "closed", rating: index % 10 });
        insert.run(id, "page", "col", id, id, props, null, new Uint8Array(), at, at, at);
      }
    });
    const started = performance.now();
    const result = queryCollection(db, {
      id: "col",
      filters: [
        { property: "status", operator: "eq", value: "open" },
        { property: "rating", operator: "gte", value: 5 },
      ],
      sorts: [{ property: "rating", direction: "desc" }],
      limit: 1000,
    });
    const elapsed = performance.now() - started;
    expect(result.rows).toHaveLength(600);
    expect(result.rows[0]?.id).toBe("row-0008");
    expect(elapsed).toBeLessThan(200);
  });

  it("refuses a missing document, a page, an unknown view, and a bad cursor", () => {
    const { db, store } = openWorld();
    expect(refusal(() => queryCollection(db, { id: "missing" }))).toBe("not_found no document missing");
    store.create({ id: "page", kind: "page", parent: null, position: "a0", key: "page" }, local);
    expect(refusal(() => queryCollection(db, { id: "page" }))).toBe("invalid_params collection.query needs a collection");
    store.create({ id: "col", kind: "collection", parent: null, position: "a1", key: "col", schema: { rating: { type: "number", name: "Rating" } } }, local);
    expect(refusal(() => queryCollection(db, { id: "col", view: "board" }))).toBe("not_found no view board");
    expect(refusal(() => queryCollection(db, { id: "col", cursor: "not-a-token" }))).toBe("invalid_params cursor is not a page token");
    expect(refusal(() => queryCollection(db, { id: "col", filters: [{ property: "nope", operator: "eq", value: 1 }] }))).toBe(
      "invalid_params unknown property nope",
    );
    expect(refusal(() => queryCollection(db, { id: "col", filters: [{ property: "rating", operator: "contains", value: "1" }] }))).toBe(
      "invalid_params contains does not apply to number",
    );
    expect(refusal(() => queryCollection(db, { id: "col", filters: [{ property: "rating", operator: "eq" }] }))).toBe(
      "invalid_params eq needs a value",
    );
  });
});
