import type { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../../db/database.js";
import { text } from "../../db/rows.js";
import { removeTempDirs, tempDatabaseFile } from "../../db/temp-database.test-util.js";
import { Hub } from "../../protocol/hub.js";
import type { Services } from "../../protocol/dispatch.js";
import { closeDocumentStore } from "../store.js";
import { httpDocumentsSession } from "./session.js";
import { documentsMcpServer } from "./tools.js";

const NOW = "2026-01-02T03:04:05.000Z";
const databases: DatabaseSync[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  for (const db of databases.splice(0)) {
    closeDocumentStore(db);
    db.close();
  }
  removeTempDirs();
});

describe("documents MCP tools", () => {
  it("searches, reads, lists, writes, edits, and appends to the inbox", async () => {
    const world = await openClient("write");
    const listed = await world.client.listTools();
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
      "add_to_inbox",
      "edit_document",
      "list_documents",
      "read_document",
      "search_documents",
      "write_document",
    ]);

    const plan = await call(world.client, "write_document", { path: "Plan", body: "the plan" });
    expect(plan.isError).toBe(false);
    const planId = stringField(plan.json, "id");
    const source = await call(world.client, "write_document", { path: "Source", body: "see [[Plan]]" });
    expect(stringField(source.json, "body")).toContain(`maru://document/${planId}`);
    const read = await call(world.client, "read_document", { id: planId });
    expect(read.json).toMatchObject({ id: planId, title: "Plan", path: "Plan", backlinkCount: 1 });

    const found = await call(world.client, "search_documents", { query: "plan" });
    const documents = arrayField(found.json, "documents");
    expect(documents).toEqual(expect.arrayContaining([expect.objectContaining({ id: planId, path: "Plan", title: "Plan" })]));

    await call(world.client, "write_document", { path: "Folder", body: "parent" });
    const child = await call(world.client, "write_document", { path: "Folder/Child", body: "marigold grows" });
    expect(stringField(child.json, "path")).toBe("Folder/Child");
    const searched = await call(world.client, "search_documents", { query: "marigold" });
    expect(arrayField(searched.json, "documents")).toEqual([
      expect.objectContaining({ path: "Folder/Child", title: "Child" }),
    ]);
    const children = await call(world.client, "list_documents", { path: "Folder" });
    expect(children.json).toMatchObject({
      kind: "children",
      documents: [expect.objectContaining({ title: "Child", path: "Folder/Child" })],
      nextCursor: null,
    });

    const missing = await call(world.client, "write_document", { path: "Missing/Child", body: "no" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("no document Missing");

    await call(world.client, "write_document", { id: "twina", title: "Twin", body: "a" });
    await call(world.client, "write_document", { id: "twinb", title: "Twin", body: "b" });
    const twins = await call(world.client, "read_document", { path: "Twin" });
    expect(twins.isError).toBe(false);
    expect(arrayField(twins.json, "candidates")).toHaveLength(2);
    expect(twins.json).not.toHaveProperty("body");
    const clash = await call(world.client, "write_document", { path: "Twin", body: "no" });
    expect(clash.text).toContain("more than one document");

    const edited = await call(world.client, "edit_document", { id: planId, old_text: "the plan", new_text: "the revised plan" });
    expect(stringField(edited.json, "body")).toBe("the revised plan");
    expect(await call(world.client, "edit_document", { id: planId, old_text: "absent", new_text: "x" })).toMatchObject({
      isError: true,
      text: "old_text does not occur",
    });
    await call(world.client, "write_document", { id: "repeat", title: "Repeat", body: "same same" });
    const repeat = await call(world.client, "read_document", { path: "Repeat" });
    expect(
      await call(world.client, "edit_document", { id: stringField(repeat.json, "id"), old_text: "same", new_text: "other" }),
    ).toMatchObject({ isError: true, text: "old_text occurs more than once" });

    const first = await call(world.client, "add_to_inbox", { text: "hello", title: "Captured" });
    expect(stringField(first.json, "body")).toBe("## 2026-01-02\n\n### Captured\n\nhello\n");
    const second = await call(world.client, "add_to_inbox", { text: "again" });
    expect(stringField(second.json, "body")).toContain("hello\n\n## 2026-01-02\n\nagain\n");

    const revision = world.db.prepare("SELECT author, body FROM document_revisions WHERE document = ?").all(planId);
    expect(revision.map((row) => text(row, "author"))).toContain("agent");
    expect(actions(world.db, "mcp.write").length).toBeGreaterThan(0);
    expect(actions(world.db, "mcp.write").every((row) => row.actor === "agent")).toBe(true);
  });

  it("refuses a write from a read-only token and while the main device is moving", async () => {
    const quiet = await openClient("read");
    const refused = await call(quiet.client, "write_document", { path: "Plan", body: "no" });
    expect(refused).toMatchObject({ isError: true, text: "This token can only search, read, and list." });
    expect(actions(quiet.db, "mcp.write")).toEqual([]);

    const moving = await openClient("write", "The main device is moving to test-box.");
    const held = await call(moving.client, "add_to_inbox", { text: "no" });
    expect(held).toMatchObject({ isError: true, text: "The main device is moving to test-box." });
    expect(actions(moving.db, "mcp.write")).toEqual([]);
  });
});

async function openClient(
  scope: "read" | "write",
  refusal: string | null = null,
): Promise<{ readonly db: DatabaseSync; readonly client: Client }> {
  const db = openDatabase(tempDatabaseFile());
  databases.push(db);
  migrate(db);
  const services = {
    db,
    now: () => new Date(NOW),
    hub: new Hub(db),
    move: { refusal: () => refusal },
  } as unknown as Services;
  const server = documentsMcpServer(httpDocumentsSession(services, { name: "agent", scope }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "maru-test", version: "0.0.0" });
  clients.push(client);
  await client.connect(clientTransport);
  return { db, client };
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly text: string; readonly json: Record<string, unknown> }> {
  const result = await client.callTool({ name, arguments: args });
  const block = result.content[0];
  const text = block !== undefined && "text" in block && typeof block.text === "string" ? block.text : "";
  const json = result.isError === true ? {} : asObject(JSON.parse(text));
  return { isError: result.isError === true, text, json };
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("the tool result is not an object");
  return value as Record<string, unknown>;
}

function stringField(value: Record<string, unknown>, key: string): string {
  const found = value[key];
  if (typeof found !== "string") throw new Error(`${key} is not a string`);
  return found;
}

function arrayField(value: Record<string, unknown>, key: string): unknown[] {
  const found = value[key];
  if (!Array.isArray(found)) throw new Error(`${key} is not an array`);
  return found;
}

function actions(db: DatabaseSync, action: string): { actor: string; target: string }[] {
  return db
    .prepare("SELECT actor, target FROM audit WHERE action = ? ORDER BY rowid")
    .all(action)
    .map((row) => ({ actor: text(row, "actor"), target: text(row, "target") }));
}
