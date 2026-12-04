import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import type { SecretStore } from "../secrets/store.js";
import { checkArguments } from "../tools/argument-check.js";
import {
  addConnection,
  addConnector,
  callConnection,
  CALL_FAILURES_BEFORE_ERROR,
  readConnection,
  testConnection,
  type CallToolOutcome,
  type McpClient,
} from "./connectors.js";
import { createConnectorRecovery, nextRecoveryDelay } from "./recover.js";

const T0 = "2026-01-01T00:00:00.000Z";
const databases: DatabaseSync[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const db of databases.splice(0)) db.close();
  removeTempDirs();
});

const secrets: SecretStore = {
  filePath: "memory",
  source: () => "unlock",
  locked: () => false,
  reason: () => "",
  put: () => Promise.resolve(),
  get: () => Promise.resolve(null),
  delete: () => Promise.resolve(),
  ids: () => Promise.resolve([]),
  unlock: () => Promise.resolve(),
  close: () => Promise.resolve(),
};

function fake(answer: { current: CallToolOutcome | "throw"; listing: { current: "ok" | "down" } }): McpClient & { sent: number } {
  const client = {
    sent: 0,
    listTools() {
      if (answer.listing.current === "down") return Promise.resolve({ ok: false as const, error: "unreachable", kind: "error" as const });
      return Promise.resolve({ ok: true as const, tools: [{ name: "echo", title: "echo", description: "", inputSchema: {} }] });
    },
    callTool() {
      client.sent += 1;
      if (answer.current === "throw") return Promise.reject(new Error("socket hang up"));
      return Promise.resolve(answer.current);
    },
  };
  return client;
}

async function connected(): Promise<{
  db: DatabaseSync;
  answer: { current: CallToolOutcome | "throw"; listing: { current: "ok" | "down" } };
  mcp: ReturnType<typeof fake>;
}> {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  addConnector(db, { id: "notes", title: "Notes", auth: "none", target: { transport: "http", url: "https://example.com/mcp" } }, T0);
  await addConnection(db, secrets, { id: "c1", connector: "notes", label: "a" }, T0);
  const answer = { current: { ok: true, result: {} } as CallToolOutcome | "throw", listing: { current: "ok" as "ok" | "down" } };
  const mcp = fake(answer);
  await testConnection(db, secrets, mcp, "c1", T0);
  expect(readConnection(db, "c1")?.state).toBe("connected");
  return { db, answer, mcp };
}

describe("a failed call", () => {
  it("keeps the connection connected for an invalid-params error and gives the model the text", async () => {
    const { db, answer, mcp } = await connected();
    answer.current = { ok: false, kind: "call", error: "Input validation error: unknown keyword" };
    const outcome = await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    expect(outcome).toEqual({ ok: false, state: "connected", message: "Input validation error: unknown keyword" });
    expect(readConnection(db, "c1")?.state).toBe("connected");
    const again = await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    expect(again.ok).toBe(false);
    expect(mcp.sent).toBe(2);
  });

  it("passes an isError result through without touching the state", async () => {
    const { db, answer, mcp } = await connected();
    answer.current = { ok: true, result: { isError: true, content: [{ type: "text", text: "no such page" }] } };
    const outcome = await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    expect(outcome).toMatchObject({ ok: true, result: { isError: true } });
    expect(readConnection(db, "c1")?.state).toBe("connected");
  });

  it("maps 401 to needs_auth and a permission failure to needs_permission", async () => {
    const auth = await connected();
    auth.answer.current = { ok: false, kind: "auth", error: "401" };
    expect(await callConnection(auth.db, secrets, auth.mcp, "c1", "echo", {}, T0)).toMatchObject({ state: "needs_auth" });
    expect(readConnection(auth.db, "c1")?.state).toBe("needs_auth");

    const permission = await connected();
    permission.answer.current = { ok: false, kind: "permission", error: "scope" };
    expect(await callConnection(permission.db, secrets, permission.mcp, "c1", "echo", {}, T0)).toMatchObject({
      state: "needs_permission",
    });
  });

  it("goes to error only after consecutive transient failures, and a success resets the count", async () => {
    const { db, answer, mcp } = await connected();
    answer.current = { ok: false, kind: "error", error: "HTTP 503" };
    for (let index = 1; index < CALL_FAILURES_BEFORE_ERROR; index += 1) {
      await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
      expect(readConnection(db, "c1")?.state).toBe("connected");
    }
    answer.current = { ok: true, result: {} };
    await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    answer.current = "throw";
    for (let index = 1; index < CALL_FAILURES_BEFORE_ERROR; index += 1) {
      await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
      expect(readConnection(db, "c1")?.state).toBe("connected");
    }
    const last = await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    expect(last).toMatchObject({ ok: false, state: "error" });
    expect(readConnection(db, "c1")?.state).toBe("error");
  });
});

describe("recovery", () => {
  it("relists an error connection on the backoff and returns it to connected", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T0));
    const { db, answer, mcp } = await connected();
    answer.current = { ok: false, kind: "error", error: "HTTP 503" };
    for (let index = 0; index < CALL_FAILURES_BEFORE_ERROR; index += 1) await callConnection(db, secrets, mcp, "c1", "echo", {}, T0);
    expect(readConnection(db, "c1")?.state).toBe("error");

    answer.listing.current = "down";
    const recovery = createConnectorRecovery({ db, secrets, mcp, now: () => new Date() });
    const stop = recovery.start();
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readConnection(db, "c1")?.state).toBe("error");

    answer.listing.current = "ok";
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(readConnection(db, "c1")?.state).toBe("error");
    await vi.advanceTimersByTimeAsync(90_000);
    expect(readConnection(db, "c1")?.state).toBe("connected");
    stop();
  });

  it("backs off 1, 5, 15 minutes and then hourly", () => {
    expect([0, 1, 2, 3, 9].map(nextRecoveryDelay)).toEqual([60_000, 300_000, 900_000, 3_600_000, 3_600_000]);
  });
});

describe("argument check", () => {
  const schema = { type: "object", properties: { keywords: { type: "string" }, limit: { type: "number" } }, required: ["keywords"] };

  it("names the closest property for an unknown key", () => {
    expect(checkArguments(schema, { keyword: "a" }).problem).toBe(
      'Unknown argument "keyword". Did you mean "keywords"? Missing required argument "keywords".',
    );
  });

  it("lets a valid call and a loose extra key through, and flags the extra key", () => {
    expect(checkArguments(schema, { keywords: "a" })).toEqual({ problem: null, unknown: [] });
    expect(checkArguments(schema, { keywords: "a", page: 2 })).toEqual({ problem: null, unknown: ["page"] });
  });

  it("refuses an unknown key when the schema is closed", () => {
    const closed = { ...schema, required: [], additionalProperties: false };
    expect(checkArguments(closed, { limt: 1 }).problem).toBe('Unknown argument "limt". Did you mean "limit"?');
  });
});
