import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot } from "../bots/bots.js";
import { addConnection, addConnector, testConnection, type McpClient, type McpToolList } from "../connectors/connectors.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import type { StoredToolCall } from "../loop/engine.js";
import type { SecretStore } from "../secrets/store.js";
import { runTool } from "../tools/run.js";
import { QUICK_REFUSAL } from "./context.js";

const NOW = "2026-01-02T03:04:05.000Z";
const SCHEMA = { type: "object", properties: { q: { type: "string" } }, required: ["q"], additionalProperties: false };
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
  removeTempHomes();
});

describe("quick chat connector tools", () => {
  it("calls a connector tool whose effect is read and refuses every other effect", async () => {
    const world = await setup();
    const read = await call(world, world.quick, "lookup_item");
    expect(read.status).toBe("done");
    const write = await call(world, world.quick, "update_item");
    expect(write).toMatchObject({ status: "denied", text: QUICK_REFUSAL });
    const send = await call(world, world.quick, "send_item");
    expect(send).toMatchObject({ status: "denied", text: QUICK_REFUSAL });
    const unknown = await call(world, world.quick, "mystery");
    expect(unknown).toMatchObject({ status: "denied", text: QUICK_REFUSAL });
    expect(world.called).toEqual(["lookup_item"]);

    const main = await call(world, world.main, "update_item");
    expect(main.status).toBe("done");
    expect(world.called).toEqual(["lookup_item", "update_item"]);
  });

  it("searches connector tools from a quick chat", async () => {
    const world = await setup();
    const found = await call(world, world.quick, "lookup_item", {}, "connector_search");
    expect(found.status).toBe("done");
  });
});

interface World {
  readonly db: DatabaseSync;
  readonly secrets: SecretStore;
  readonly mcp: McpClient;
  readonly quick: string;
  readonly main: string;
  readonly called: string[];
  count: number;
}

async function setup(): Promise<World> {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  createBot(db, { id: "bot-1", name: "Bot", chain: [{ account: "acct-1", model: "model-a" }] }, NOW);
  const row = db.prepare("SELECT id FROM conversations WHERE bot_id = 'bot-1' AND kind = 'main'").get();
  if (row === undefined) throw new Error("no main conversation");
  db.prepare("INSERT INTO conversations (id, bot_id, kind, created_at) VALUES ('quick-1', 'bot-1', 'quick', ?)").run(NOW);
  const secrets = memorySecrets();
  const called: string[] = [];
  const tools: McpToolList[] = ["lookup_item", "update_item", "send_item", "mystery"].map((name) => ({
    name,
    title: name,
    description: name,
    inputSchema: SCHEMA,
  }));
  const mcp: McpClient = {
    listTools: () => Promise.resolve({ ok: true, tools }),
    callTool: (input) => {
      called.push(input.name);
      return Promise.resolve({ ok: true, result: { content: [{ type: "text", text: "fine" }] } });
    },
  };
  addConnector(
    db,
    {
      id: "crm",
      title: "CRM",
      auth: "none",
      target: { transport: "http", url: "https://example.com/mcp" },
      toolRules: [
        { name: "lookup_item", effect: "read" },
        { name: "update_item", effect: "write" },
        { name: "send_item", effect: "send" },
      ],
    },
    NOW,
  );
  await addConnection(db, secrets, { id: "crm-work", connector: "crm", label: "work" }, NOW);
  expect(await testConnection(db, secrets, mcp, "crm-work", NOW)).toMatchObject({ outcome: "ok" });
  return { db, secrets, mcp, quick: "quick-1", main: text(row.id), called, count: 0 };
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("expected text");
  return value;
}

async function call(
  world: World,
  conversationId: string,
  tool: string,
  args: Record<string, unknown> = { q: "x" },
  name: "connector_call" | "connector_search" = "connector_call",
) {
  world.count += 1;
  const id = `step-${String(world.count)}`;
  world.db
    .prepare("INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts, queued) VALUES (?, ?, 'user', 'running', ?, '[]', 0)")
    .run(`turn-${id}`, conversationId, NOW);
  world.db
    .prepare("INSERT INTO messages (id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, created_at) VALUES (?, ?, ?, 'step', 'bot-1', '', NULL, ?, ?)")
    .run(id, conversationId, world.count, `turn-${id}`, NOW);
  const stored: StoredToolCall = {
    id: `call-${id}`,
    name,
    arguments: JSON.stringify(name === "connector_search" ? { query: tool } : { connection: "crm", tool, arguments: args }),
    botId: "bot-1",
    conversationId,
    turnId: `turn-${id}`,
    messageId: id,
    signal: new AbortController().signal,
  };
  return runTool({ db: world.db, dataDir: tempHome().dataDir, secrets: world.secrets, mcp: world.mcp }, stored);
}

function memorySecrets(): SecretStore {
  const map = new Map<string, string>();
  return {
    filePath: "memory",
    source: () => "unlock",
    locked: () => false,
    reason: () => "",
    put: (id, value) => {
      map.set(id, value);
      return Promise.resolve();
    },
    get: (id) => Promise.resolve(map.get(id) ?? null),
    delete: (id) => {
      map.delete(id);
      return Promise.resolve();
    },
    ids: () => Promise.resolve([...map.keys()]),
    unlock: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}
