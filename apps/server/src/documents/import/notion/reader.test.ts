import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../../../daemon/temp-home.test-util.js";
import { loadNotionReader } from "./reader.js";
import type { NotionBlock, NotionClient, NotionPage, PageParent } from "./client.js";

const CREATED = "2026-01-02T03:04:05.000Z";
const UPDATED = "2026-01-03T03:04:05.000Z";
const GUIDE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ROW = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OLD = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CHILD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbba";
const CHILD_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

afterEach(() => {
  removeTempHomes();
});

function page(id: string, title: string, parent: PageParent, archived = false): NotionPage {
  return { id, title, created: CREATED, updated: UPDATED, archived, parent, properties: {} };
}

function notionClient(partial: Pick<NotionClient, "searchPages" | "children" | "block">): NotionClient {
  return {
    searchDatabases: () => Promise.resolve([]),
    readObject: () => Promise.reject(new Error("unexpected read")),
    queryRows: () => Promise.resolve([]),
    pageProperty: () => Promise.resolve([]),
    ...partial,
  };
}

function block(id: string, type: string, data: Record<string, unknown>, hasChildren = false): NotionBlock {
  return { id, type, hasChildren, data };
}

describe("Notion reader", () => {
  it("skips archived pages and database rows", async () => {
    const { dataDir } = tempHome();
    const guide = page(GUIDE, "Guide", { type: "workspace" });
    const childB = page(CHILD_B, "B", { type: "page", id: GUIDE });
    const childA = page(CHILD_A, "A", { type: "page", id: GUIDE });
    const client = notionClient({
      searchPages: () =>
        Promise.resolve([
          childA,
          childB,
          guide,
          page(ROW, "Row", { type: "database", id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }),
          page(OLD, "Old", { type: "workspace" }, true),
        ]),
      children: (id) =>
        Promise.resolve(
          id === GUIDE
            ? [
                block(CHILD_B, "child_page", { title: "B" }),
                block(CHILD_A, "child_page", { title: "A" }),
              ]
            : [],
        ),
      block: () => Promise.reject(new Error("unexpected block read")),
    });
    const reader = await loadNotionReader({ label: "Example", dataDir, client, now: CREATED });
    const documents = reader.documents();
    expect(documents.map((item) => item.sourceId).sort()).toEqual([CHILD_A, CHILD_B, GUIDE].sort());
    const byId = new Map(documents.map((item) => [item.sourceId, item]));
    expect(byId.get(GUIDE)?.parentSourceId).toBeNull();
    expect(byId.get(GUIDE)?.position).toBe("a0");
    expect(byId.get(CHILD_B)?.parentSourceId).toBe(GUIDE);
    expect(byId.get(CHILD_B)?.position).toBe("a0");
    expect(byId.get(CHILD_A)?.position).toBe("a1");
    expect(reader.sourceCounts().pages).toBe(3);
    expect(reader.skipped()).toContainEqual({ rule: "database row", count: 1, role: "other" });
    expect(reader.skipped()).toContainEqual({ rule: "archived", count: 1, role: "other" });
    expect(reader.skipped()).toContainEqual({ rule: "comments", count: 0, role: "other" });
    expect(reader.ownerConfirmed).toBe(true);
    expect(earlier("a0", "a0/2")).toBe(true);
    expect(earlier("a0/2", "a1")).toBe(true);
  });

  it("keeps attachments on the first part of a split body", async () => {
    const { dataDir } = tempHome();
    const long = "a".repeat(30);
    const client = notionClient({
      searchPages: () => Promise.resolve([page(GUIDE, "Guide", { type: "workspace" })]),
      children: () =>
        Promise.resolve([
          block("para", "paragraph", { rich_text: [{ type: "text", plain_text: long }] }),
          block("file", "file", {
            type: "file",
            file: { url: "https://files.example/brief.txt", expiry_time: "2099-01-01T00:00:00.000Z" },
            caption: [],
          }),
        ]),
      block: () => Promise.reject(new Error("unexpected block read")),
    });
    const reader = await loadNotionReader({
      label: "Example",
      dataDir,
      client,
      now: CREATED,
      bodyLimit: 20,
      fetch: () => Promise.resolve(new Response(Uint8Array.of(1), { status: 200, headers: { "content-type": "text/plain" } })),
      storeFile: () => Promise.resolve("ab".repeat(32)),
    });
    const documents = reader.documents();
    expect(documents.length).toBeGreaterThan(1);
    expect(documents[0]?.attachments).toEqual([{ name: "brief.txt" }]);
    expect(documents[0]?.sourceId).toBe(GUIDE);
    expect(documents[0]?.position).toBe("a0");
    expect(documents[1]?.sourceId).toBe(`${GUIDE}:part:2`);
    expect(documents[1]?.position).toBe("a0/2");
    expect(documents[1]?.title).toBe("Guide (2)");
    expect(documents.slice(1).every((item) => item.attachments === undefined)).toBe(true);
  });
});

function earlier(left: string, right: string): boolean {
  return left < right;
}
