import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { insertMessage } from "../conversations/messages.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import type { StoredToolCall } from "../loop/engine.js";
import { runTool, type ToolEnvironment } from "./run.js";
import { searchHistory } from "./history.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

describe("searchHistory", () => {
  it("finds a message in this conversation and not the same words in another", () => {
    const fixture = openPair();
    insertUser(fixture.db, fixture.first, "east lighthouse-token");
    insertUser(fixture.db, fixture.second, "west lighthouse-token");

    const found = searchHistory(fixture.db, fixture.first, "lighthouse-token", 5);
    expect(found.status).toBe("done");
    expect(found.text).toContain("lighthouse-token");
    expect(found.text).toContain("east");
    expect(found.text).not.toContain("west");
  });

  it("reports no matches when the words are absent", () => {
    const fixture = openPair();
    insertUser(fixture.db, fixture.first, "east lighthouse-token");
    expect(searchHistory(fixture.db, fixture.first, "meadow", 5)).toMatchObject({
      status: "done",
      text: "No matches.",
    });
  });

  it("fails a query of only punctuation", () => {
    const fixture = openPair();
    expect(searchHistory(fixture.db, fixture.first, "???", 5)).toMatchObject({
      status: "failed",
      text: "The query is empty.",
    });
  });

  it("runs a stored history step in read-only and returns the old text", async () => {
    const fixture = openPair();
    insertUser(fixture.db, fixture.first, "east lighthouse-token");
    const step = insertStep(fixture, { query: "lighthouse-token" });
    const outcome = await runTool(env(fixture), toolCall(fixture, step, { query: "lighthouse-token" }));
    expect(outcome.status).toBe("done");
    expect(outcome.text).toContain("east lighthouse-token");
  });
});

interface Fixture {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly first: string;
  readonly second: string;
}

function openPair(): Fixture {
  const filename = tempDatabaseFile();
  const db = openDatabase(filename);
  dbs.push(db);
  migrate(db);
  createBot(db, { id: "bot-1", name: "Bot" }, NOW);
  createBot(db, { id: "bot-2", name: "Other" }, NOW);
  db.prepare("UPDATE bots SET permission_mode = 'read-only' WHERE id = 'bot-1'").run();
  const conversations = listBots(db).conversations;
  const first = conversations.find((item) => item.bot === "bot-1")?.id;
  const second = conversations.find((item) => item.bot === "bot-2")?.id;
  if (first === undefined || second === undefined) throw new Error("no conversation");
  return { db, dataDir: dirname(filename), first, second };
}

function insertUser(db: DatabaseSync, conversationId: string, text: string): void {
  insertMessage(db, {
    id: randomUUID(),
    conversationId,
    kind: "user",
    authorBotId: null,
    turnId: null,
    text,
    data: {},
    createdAt: NOW,
    unread: false,
  });
}

function env(fixture: Fixture): ToolEnvironment {
  return { db: fixture.db, dataDir: fixture.dataDir };
}

function insertStep(fixture: Fixture, args: unknown): { messageId: string; turnId: string } {
  const turnId = randomUUID();
  const messageId = randomUUID();
  fixture.db
    .prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts)
       VALUES (?, ?, 'user', 'running', ?, '[]')`,
    )
    .run(turnId, fixture.first, NOW);
  insertMessage(fixture.db, {
    id: messageId,
    conversationId: fixture.first,
    kind: "step",
    authorBotId: "bot-1",
    turnId,
    text: "",
    data: {
      tool: "history",
      status: "running",
      summary: "",
      narration: null,
      callId: "call-1",
      arguments: JSON.stringify(args),
      batch: "batch-1",
    },
    createdAt: NOW,
    unread: false,
  });
  return { messageId, turnId };
}

function toolCall(fixture: Fixture, step: { messageId: string; turnId: string }, args: unknown): StoredToolCall {
  return {
    id: "call-1",
    name: "history",
    arguments: JSON.stringify(args),
    botId: "bot-1",
    conversationId: fixture.first,
    turnId: step.turnId,
    messageId: step.messageId,
    signal: new AbortController().signal,
  };
}
