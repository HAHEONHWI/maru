import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { migrate, openDatabase } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { Hub } from "../protocol/hub.js";
import { decodeBase64Url, encodeBase64Url } from "./bytes.js";
import { linksIn, resolveTitle, resolveWikiLinks, type LinkTarget } from "./links.js";
import { closeDocumentStore, documentStore } from "./store.js";

const FILE = "ab".repeat(32);
const SHOT = "cd".repeat(32);
const local = { kind: "local" as const };
const databases: DatabaseSync[] = [];

const plan: LinkTarget = { id: "document-plan", title: "Project plan", aliases: ["roadmap"] };

const body = [
  "See [Project plan](maru://document/document-plan#Decisions).",
  "![card](maru://document/document-plan)",
  "[[Missing title]]",
  "[[Project plan|the plan]]",
  "![[Project plan]]",
  `![shot](maru://media/${SHOT})`,
  `[file](maru://media/${FILE})`,
  "https://example.com",
  "not `[[Missing title]]` a link",
  "```",
  "[[Missing title]]",
  "```",
  "\\[\\[Not a link\\]\\]",
].join("\n");

afterEach(() => {
  for (const db of databases.splice(0)) {
    closeDocumentStore(db);
    db.close();
  }
  vi.useRealTimers();
  removeTempDirs();
});

describe("links in a document body", () => {
  it("reads links, embeds, unresolved titles, and media, and skips code", () => {
    const parsed = linksIn(body, [plan]);
    expect(parsed.links).toEqual([
      { kind: "link", toDocument: "document-plan", targetText: "document-plan" },
      { kind: "embed", toDocument: "document-plan", targetText: "document-plan" },
      { kind: "link", toDocument: null, targetText: "Missing title" },
      { kind: "link", toDocument: "document-plan", targetText: "Project plan" },
      { kind: "embed", toDocument: "document-plan", targetText: "Project plan" },
    ]);
    expect(parsed.media).toEqual([SHOT, FILE]);
    expect(linksIn(`![a](maru://media/${FILE})\n[b](maru://media/${FILE})`, []).media).toEqual([FILE]);
  });

  it("resolves one title and leaves an ambiguous or missing title as wiki text", () => {
    const documents = [plan];
    expect(resolveWikiLinks("[[Project plan]]", documents)).toBe("[Project plan](maru://document/document-plan)");
    expect(resolveWikiLinks("[[project plan]]", documents)).toBe("[project plan](maru://document/document-plan)");
    expect(resolveWikiLinks("[[roadmap]]", documents)).toBe("[roadmap](maru://document/document-plan)");
    expect(resolveWikiLinks("[[Project plan|the plan]]", documents)).toBe("[the plan](maru://document/document-plan)");
    expect(resolveWikiLinks("[[Project plan#Decisions]]", documents)).toBe("[Project plan](maru://document/document-plan#Decisions)");
    expect(resolveWikiLinks("[[Project plan#Decisions|the plan]]", documents)).toBe(
      "[the plan](maru://document/document-plan#Decisions)",
    );
    expect(resolveWikiLinks("![[Project plan]]", documents)).toBe("![Project plan](maru://document/document-plan)");
    expect(resolveWikiLinks("[[Missing]] [[Project plan]]", documents)).toBe("[[Missing]] [Project plan](maru://document/document-plan)");
    expect(resolveWikiLinks("keep `[[Project plan]]`\n```\n[[Project plan]]\n```", documents)).toBe(
      "keep `[[Project plan]]`\n```\n[[Project plan]]\n```",
    );
    expect(resolveWikiLinks("[[Twin]]", [
      { id: "a", title: "Twin", aliases: [] },
      { id: "b", title: "Twin", aliases: [] },
    ])).toBe("[[Twin]]");
  });

  it("stops at the first step that has two candidates", () => {
    expect(resolveTitle("Plan", [
      { id: "a", title: "Plan", aliases: [] },
      { id: "b", title: "Other", aliases: ["Plan"] },
    ])).toBe("a");
    expect(resolveTitle("plan", [
      { id: "a", title: "Plan", aliases: [] },
      { id: "b", title: "PLAN", aliases: [] },
      { id: "c", title: "Other", aliases: ["plan"] },
    ])).toBeNull();
  });
});

describe("derived link rows", () => {
  it("stores the parsed rows and a files property, and keeps relation rows", () => {
    vi.useFakeTimers();
    const { db, store } = openWorld();
    store.create(page("document-plan", "k-plan", { title: "Project plan", props: { aliases: ["roadmap"] } }), local);
    store.create(page("source", "k-source", { title: "Source", body, props: { files: [FILE, "not-a-hash"] } }), local);
    db.prepare(
      "INSERT INTO document_links (from_document, to_document, target_text, kind, property_id) VALUES ('source', NULL, 'rel', 'relation', NULL)",
    ).run();
    pushText(store, "source", "body", `${body}\n`, "k-push");
    vi.advanceTimersByTime(1000);

    expect(linkRows(db, "source")).toEqual([
      { kind: "relation", toDocument: null, targetText: "rel" },
      { kind: "link", toDocument: "document-plan", targetText: "document-plan" },
      { kind: "embed", toDocument: "document-plan", targetText: "document-plan" },
      { kind: "link", toDocument: null, targetText: "Missing title" },
      { kind: "link", toDocument: "document-plan", targetText: "Project plan" },
      { kind: "embed", toDocument: "document-plan", targetText: "Project plan" },
    ]);
    expect(mediaRows(db, "source")).toEqual([FILE, SHOT]);
  });

  it("keeps an id link across a rename and fills [[New title]] without rewriting the body", () => {
    vi.useFakeTimers();
    const { db, store } = openWorld();
    store.create(
      page("source", "k-source", { body: "See [[New title]] and [Plan](maru://document/plan)." }),
      local,
    );
    expect(linkRows(db, "source")).toEqual([
      { kind: "link", toDocument: null, targetText: "New title" },
      { kind: "link", toDocument: null, targetText: "plan" },
    ]);

    store.create(page("plan", "k-plan", { title: "Plan" }), local);
    expect(linkRows(db, "source")).toEqual([
      { kind: "link", toDocument: null, targetText: "New title" },
      { kind: "link", toDocument: "plan", targetText: "plan" },
    ]);

    pushText(store, "plan", "title", "New title", "k-rename");
    vi.advanceTimersByTime(1000);
    expect(linkRows(db, "source")).toEqual([
      { kind: "link", toDocument: "plan", targetText: "New title" },
      { kind: "link", toDocument: "plan", targetText: "plan" },
    ]);
    const row = db.prepare("SELECT body FROM documents WHERE id = 'source'").get();
    if (row === undefined) throw new Error("source document is missing");
    expect(text(row, "body")).toContain("[[New title]]");
  });
});

function openWorld() {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  const clock = { at: new Date("2026-01-02T03:04:05.000Z") };
  const store = documentStore(db, () => clock.at, new Hub(db));
  return { db, store };
}

function page(
  id: string,
  key: string,
  extra: { title?: string; body?: string; props?: unknown } = {},
) {
  return {
    id,
    kind: "page" as const,
    parent: null,
    position: "a0",
    key,
    ...(extra.title === undefined ? {} : { title: extra.title }),
    ...(extra.body === undefined ? {} : { body: extra.body }),
    ...(extra.props === undefined ? {} : { props: extra.props }),
  };
}

function linkRows(db: DatabaseSync, id: string): { kind: string; toDocument: string | null; targetText: string }[] {
  return db
    .prepare("SELECT kind, to_document, target_text FROM document_links WHERE from_document = ? ORDER BY id")
    .all(id)
    .map((row) => ({ kind: text(row, "kind"), toDocument: textOrNull(row, "to_document"), targetText: text(row, "target_text") }));
}

function mediaRows(db: DatabaseSync, id: string): string[] {
  return db
    .prepare("SELECT media_id FROM document_media WHERE document = ? ORDER BY media_id")
    .all(id)
    .map((row) => text(row, "media_id"));
}

function pushText(store: ReturnType<typeof documentStore>, id: string, field: "title" | "body", value: string, key: string): void {
  const doc = new Y.Doc({ gc: true });
  const result = store.sync({ documents: [{ id, stateVector: encodeBase64Url(Y.encodeStateVector(doc)) }] });
  const entry = result.documents[0];
  if (entry === undefined) throw new Error("sync returned nothing");
  Y.applyUpdate(doc, decodeBase64Url(entry.update));
  const prior = Y.encodeStateVector(doc);
  const textNode = doc.getText(field);
  textNode.delete(0, textNode.length);
  textNode.insert(0, value);
  store.push({ id, update: encodeBase64Url(Y.encodeStateAsUpdate(doc, prior)), key }, local);
}
