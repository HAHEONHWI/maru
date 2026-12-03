import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { setToolRunner, unavailableTool, type StoredToolCall } from "../loop/engine.js";
import type { SecretStore } from "../secrets/store.js";
import { assessInstalled, installToolRunner } from "../tools/run.js";
import { addConnection, addConnector, testConnection, type McpClient, type McpToolList } from "./connectors.js";
import { driveApprovalNote, driveCallAsks, driveCallEffect } from "./drive-sharing.js";

const NOW = "2026-01-02T03:04:05.000Z";
const FOLDER = "application/vnd.google-apps.folder";
const TOOLS = [
  "drive_get_file",
  "drive_search_files",
  "drive_list_permissions",
  "drive_get_sharing_link",
  "drive_share_file",
  "drive_update_permission",
  "drive_remove_permission",
  "drive_transfer_ownership",
];

const databases: DatabaseSync[] = [];
let steps = 0;

afterEach(() => {
  setToolRunner(unavailableTool);
  for (const db of databases.splice(0)) db.close();
  removeTempDirs();
  removeTempHomes();
});

describe("Drive sharing rules", () => {
  it("asks before every share, raised role, and ownership transfer", () => {
    expect(driveCallAsks("drive_share_file", { file_id: "f", type: "anyone" })).toBe(true);
    expect(driveCallAsks("drive_share_file", { file_id: "f", type: "domain", domain: "example.com" })).toBe(true);
    expect(driveCallAsks("drive_share_file", { file_id: "f", email: "test@example.com" })).toBe(true);
    expect(driveCallAsks("drive_transfer_ownership", { file_id: "f", email: "test@example.com" })).toBe(true);
    expect(driveCallAsks("drive_update_permission", { file_id: "f", permission_id: "p", role: "writer" })).toBe(true);
    expect(driveCallAsks("drive_update_permission", { file_id: "f", permission_id: "p", role: "reader" })).toBe(false);
    expect(driveCallAsks("drive_update_permission", { file_id: "f", permission_id: "p", expiration_time: "2026-12-31T00:00:00Z" })).toBe(false);
    expect(driveCallAsks("drive_remove_permission", { file_id: "f", permission_id: "p" })).toBe(false);
    expect(driveCallAsks("drive_list_permissions", { file_id: "f" })).toBe(false);
  });

  it("marks a person or group reader share as send and link, domain, and edit shares as irreversible", () => {
    expect(driveCallEffect("drive_share_file", { file_id: "f", email: "test@example.com" })).toBe("send");
    expect(driveCallEffect("drive_share_file", { file_id: "f", type: "group", email: "team@example.com", role: "commenter" })).toBe("send");
    expect(driveCallEffect("drive_share_file", { file_id: "f", email: "test@example.com", role: "writer" })).toBe("irreversible");
    expect(driveCallEffect("drive_share_file", { file_id: "f", type: "anyone" })).toBe("irreversible");
    expect(driveCallEffect("drive_transfer_ownership", { file_id: "f", email: "test@example.com" })).toBe("irreversible");
    expect(driveCallEffect("drive_update_permission", { file_id: "f", permission_id: "p", role: "reader" })).toBe("write");
    expect(driveCallEffect("drive_remove_permission", { file_id: "f", permission_id: "p" })).toBe("write");
    expect(driveCallEffect("drive_list_permissions", { file_id: "f" })).toBeNull();
  });

  it("says who gets access and when it reaches outside the account", () => {
    const folder = { name: "Portfolio", folder: true, items: 5, more: false };
    expect(driveApprovalNote("drive_share_file", { file_id: "f", type: "anyone" }, "test@example.com", folder)).toBe(
      'Anyone with the link can view the folder "Portfolio" and everything in it (5 items). This is visible outside your account. Removing access later does not take back copies people already downloaded.',
    );
    expect(driveApprovalNote("drive_share_file", { file_id: "f", email: "other@example.org", role: "writer" }, "test@example.com", null)).toBe(
      "other@example.org (user) can edit the item f (its name could not be read). This address is outside your domain.",
    );
    expect(driveApprovalNote("drive_share_file", { file_id: "f", email: "peer@example.com" }, "test@example.com", null)).not.toContain("outside");
    expect(driveApprovalNote("drive_transfer_ownership", { file_id: "f", email: "new@example.com" }, null, { name: "Plan", folder: false, items: null, more: false })).toContain(
      'new@example.com becomes the owner of the file "Plan"',
    );
  });
});

describe("Drive sharing approvals", () => {
  it("stops an anyone share on a folder at a card that names the folder and its items", async () => {
    const { calls, conversationId, db } = await driveWorld();
    const assessed = await assessInstalled(storedCall(db, conversationId, "drive_share_file", { file_id: "folder-1", type: "anyone", role: "reader" }));
    expect(assessed).toMatchObject({ kind: "ruled", decision: "ask" });
    const summary = assessed?.kind === "ruled" ? assessed.summary : "";
    expect(summary).toContain('Anyone with the link can view the folder "Portfolio" and everything in it (5 items).');
    expect(summary).toContain("visible outside your account");
    expect(calls.map((call) => call.name)).toEqual(["drive_get_file", "drive_search_files"]);
    expect(calls.some((call) => call.name === "drive_share_file")).toBe(false);
  });

  it("asks for ownership transfer even when a rule marks the tool as read", async () => {
    const { conversationId, db } = await driveWorld({ drive_transfer_ownership: "read", drive_share_file: "read" });
    for (const [tool, args] of [
      ["drive_transfer_ownership", { file_id: "folder-1", email: "new@example.com" }],
      ["drive_share_file", { file_id: "folder-1", type: "domain", domain: "example.org" }],
      ["drive_share_file", { file_id: "folder-1", email: "test@example.com" }],
    ] as const) {
      expect(await assessInstalled(storedCall(db, conversationId, tool, args))).toMatchObject({ decision: "ask" });
    }
  });

  it("lets listing, removing, and narrowing run without a card", async () => {
    const { calls, conversationId, db } = await driveWorld();
    for (const [tool, args] of [
      ["drive_list_permissions", { file_id: "folder-1" }],
      ["drive_get_sharing_link", { file_id: "folder-1" }],
      ["drive_remove_permission", { file_id: "folder-1", permission_id: "p" }],
      ["drive_update_permission", { file_id: "folder-1", permission_id: "p", role: "reader" }],
    ] as const) {
      expect(await assessInstalled(storedCall(db, conversationId, tool, args))).toMatchObject({ decision: "allow" });
    }
    expect(calls).toEqual([]);
  });
});

async function driveWorld(rules: Record<string, "read"> = {}) {
  const db = openDatabase(tempDatabaseFile());
  databases.push(db);
  migrate(db);
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const tools: McpToolList[] = TOOLS.map((name) => ({ name, title: name, description: name, inputSchema: { type: "object", properties: {} } }));
  let listing = true;
  const mcp: McpClient = {
    listTools: () => Promise.resolve({ ok: true, tools }),
    callTool: (input) => {
      if (!listing) calls.push({ name: input.name, arguments: input.arguments });
      const body =
        input.name === "drive_get_file"
          ? { id: "folder-1", name: "Portfolio", mimeType: FOLDER }
          : { files: [1, 2, 3, 4, 5].map((n) => ({ id: `file-${String(n)}` })) };
      return Promise.resolve({ ok: true, result: { content: [{ type: "text", text: JSON.stringify(body) }] } });
    },
  };
  const secrets = memorySecrets();
  addConnector(
    db,
    {
      id: "drive",
      title: "Google Drive",
      auth: "none",
      target: { transport: "http", url: "https://example.com/mcp/drive" },
      toolRules: Object.entries(rules).map(([name, effect]) => ({ name, effect })),
    },
    NOW,
  );
  await addConnection(db, secrets, { id: "drive-work", connector: "drive", label: "work" }, NOW);
  expect(await testConnection(db, secrets, mcp, "drive-work", NOW)).toMatchObject({ outcome: "ok" });
  listing = false;
  installToolRunner({ db, dataDir: tempHome().dataDir, secrets, mcp });
  db.prepare(
    `INSERT INTO accounts (id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error)
     VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  createBot(db, { id: "bot-1", name: "Bot", chain: [{ account: "acct-1", model: "model-a" }], permission: "full", confirm: "full-access" }, NOW);
  const conversation = listBots(db).conversations[0];
  if (conversation === undefined) throw new Error("no conversation");
  return { calls, conversationId: conversation.id, db };
}

function storedCall(db: DatabaseSync, conversationId: string, tool: string, args: Record<string, unknown>): StoredToolCall {
  steps += 1;
  const messageId = `drive-step-${String(steps)}`;
  db.prepare(
    `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts, queued)
     VALUES (?, ?, 'user', 'running', ?, '[]', 0)`,
  ).run(`turn-${messageId}`, conversationId, NOW);
  db.prepare(
    `INSERT INTO messages (id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, created_at)
     VALUES (?, ?, ?, 'step', 'bot-1', '', NULL, ?, ?)`,
  ).run(messageId, conversationId, steps, `turn-${messageId}`, NOW);
  return {
    id: `call-${messageId}`,
    name: "connector_call",
    arguments: JSON.stringify({ connection: "drive", tool, arguments: args }),
    botId: "bot-1",
    conversationId,
    turnId: `turn-${messageId}`,
    messageId,
    signal: new AbortController().signal,
  };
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
