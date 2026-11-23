import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../db/database.js";
import { int, text, textOrNull } from "../db/rows.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { renderEvent } from "../protocol/events.js";
import { MethodError } from "../protocol/errors.js";
import { botFolder } from "../permissions/paths.js";
import { createBot, deleteBot, listBots } from "./bots.js";
import { provisionBotFolder, removeBotFolder, writeBotFile } from "./files.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: { close(): void }[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

describe("deleteBot", () => {
  it("removes a bot that has Workers, and keeps another bot's Worker", () => {
    const db = openDatabase(tempDatabaseFile());
    dbs.push(db);
    migrate(db);
    createBot(db, { id: "bot-a", name: "A" }, NOW);
    createBot(db, { id: "bot-b", name: "B" }, NOW);
    const conversations = listBots(db).conversations;
    const convA = conversations.find((conversation) => conversation.bot === "bot-a");
    const convB = conversations.find((conversation) => conversation.bot === "bot-b");
    if (convA === undefined || convB === undefined) throw new Error("no conversation");
    db.prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts)
       VALUES ('turn-a', ?, 'user', 'done', ?, '[]')`,
    ).run(convA.id, NOW);
    const insert = db.prepare(
      `INSERT INTO workers (
        id, bot_id, conversation_id, turn_id, kind, prompt, status, title, transcript_conversation_id,
        capabilities, started_at, updated_at
      ) VALUES (?, ?, ?, ?, 'terminal', 'prompt', ?, 'Title', ?, '[]', ?, ?)`,
    );
    insert.run("worker-done", "bot-a", convA.id, "turn-a", "done", null, NOW, NOW);
    insert.run("worker-running", "bot-a", convA.id, "turn-a", "running", null, NOW, NOW);
    insert.run("worker-b", "bot-b", convB.id, null, "done", convA.id, NOW, NOW);

    deleteBot(db, "bot-a", NOW);

    expect(listBots(db).bots.map((bot) => bot.id)).toEqual(["bot-b"]);
    expect(db.prepare("SELECT id FROM workers ORDER BY id").all().map((row) => text(row, "id"))).toEqual(["worker-b"]);
    const kept = db.prepare("SELECT transcript_conversation_id FROM workers WHERE id = 'worker-b'").get();
    if (kept === undefined) throw new Error("the other bot's Worker was removed");
    expect(textOrNull(kept, "transcript_conversation_id")).toBeNull();
    expect(db.prepare("SELECT id FROM conversations WHERE id = ?").get(convA.id)).toBeUndefined();
  });

  it("keeps an archived bots row, removes the conversation and the folder, and a second delete is not_found", async () => {
    const database = tempDatabaseFile();
    const dataDir = join(database, "..");
    const db = openDatabase(database);
    dbs.push(db);
    migrate(db);
    createBot(db, { id: "bot-a", name: "A" }, NOW);
    createBot(db, { id: "bot-b", name: "B" }, NOW);
    const conversations = listBots(db).conversations;
    const convA = conversations.find((conversation) => conversation.bot === "bot-a");
    const convB = conversations.find((conversation) => conversation.bot === "bot-b");
    if (convA === undefined || convB === undefined) throw new Error("no conversation");
    db.prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts)
       VALUES ('turn-a', ?, 'user', 'done', ?, '[]')`,
    ).run(convA.id, NOW);
    db.prepare(
      `INSERT INTO messages (
        id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, replaced_by, created_at
      ) VALUES ('msg-a', ?, 1, 'user', 'bot-a', 'hello', NULL, 'turn-a', NULL, ?)`,
    ).run(convA.id, NOW);
    db.prepare(
      `INSERT INTO messages (
        id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, replaced_by, created_at
      ) VALUES ('msg-b', ?, 1, 'user', 'bot-a', 'from a', NULL, NULL, 'msg-a', ?)`,
    ).run(convB.id, NOW);
    db.prepare("INSERT INTO reactions (message_id, actor, emoji, created_at) VALUES ('msg-a', 'local', '👍', ?)").run(NOW);
    db.prepare(
      `INSERT INTO approvals (id, bot_id, conversation_id, tool, summary, detail, status, expires_at)
       VALUES ('appr-a', 'bot-a', ?, 'shell', 'run', NULL, 'pending', ?)`,
    ).run(convA.id, NOW);
    db.prepare(
      `INSERT INTO media (id, name, type, size, conversation_id, created_at)
       VALUES ('media-a', 'note.txt', 'text/plain', 1, ?, ?)`,
    ).run(convA.id, NOW);
    await provisionBotFolder(dataDir, "bot-a", "A");
    await writeBotFile(dataDir, "bot-a", "memory/facts.md", "kept on disk", undefined);
    expect(existsSync(botFolder(dataDir, "bot-a"))).toBe(true);

    await removeBotFolder(dataDir, "bot-a");
    deleteBot(db, "bot-a", NOW);

    expect(existsSync(botFolder(dataDir, "bot-a"))).toBe(false);
    const row = db.prepare("SELECT archived_at FROM bots WHERE id = ?").get("bot-a");
    if (row === undefined) throw new Error("the bots row was removed");
    expect(text(row, "archived_at")).toBe(NOW);
    expect(int(db.prepare("SELECT count(*) AS n FROM bots WHERE id = ?").get("bot-a") ?? {}, "n")).toBe(1);
    expect(db.prepare("SELECT id FROM conversations WHERE bot_id = ?").get("bot-a")).toBeUndefined();
    expect(db.prepare("SELECT id FROM messages WHERE id = ?").get("msg-a")).toBeUndefined();
    expect(db.prepare("SELECT id FROM turns WHERE id = ?").get("turn-a")).toBeUndefined();
    expect(listBots(db).bots.map((bot) => bot.id)).toEqual(["bot-b"]);
    const kept = db.prepare("SELECT author_bot_id, replaced_by FROM messages WHERE id = 'msg-b'").get();
    if (kept === undefined) throw new Error("the other bot's message was removed");
    expect(textOrNull(kept, "author_bot_id")).toBeNull();
    expect(textOrNull(kept, "replaced_by")).toBeNull();
    const media = db.prepare("SELECT conversation_id FROM media WHERE id = 'media-a'").get();
    if (media === undefined) throw new Error("media was removed");
    expect(textOrNull(media, "conversation_id")).toBeNull();
    const event = db.prepare("SELECT seq, type, ref, created_at FROM events WHERE type = 'bot' ORDER BY seq DESC LIMIT 1").get();
    if (event === undefined) throw new Error("no bot event");
    expect(
      renderEvent(db, {
        seq: int(event, "seq"),
        type: text(event, "type"),
        ref: textOrNull(event, "ref"),
        createdAt: text(event, "created_at"),
      }),
    ).toMatchObject({ event: "bot", data: { change: "delete", id: "bot-a" } });

    let caught: unknown;
    try {
      deleteBot(db, "bot-a", NOW);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MethodError);
    expect(caught).toMatchObject({ code: "not_found" });

    const botEvents = (): number => int(db.prepare("SELECT count(*) AS n FROM events WHERE type = 'bot'").get() ?? {}, "n");
    const beforeCreate = botEvents();
    let conflict: unknown;
    try {
      createBot(db, { id: "bot-a", name: "A" }, NOW);
    } catch (error) {
      conflict = error;
    }
    expect(conflict).toBeInstanceOf(MethodError);
    expect(conflict).toMatchObject({ code: "conflict" });
    expect(int(db.prepare("SELECT count(*) AS n FROM bots WHERE id = ?").get("bot-a") ?? {}, "n")).toBe(1);
    expect(botEvents()).toBe(beforeCreate);
    expect(listBots(db).bots.map((bot) => bot.id)).toEqual(["bot-b"]);
  });

  it("answers a resend with the same key once more and stores one event", () => {
    const db = openDatabase(tempDatabaseFile());
    dbs.push(db);
    migrate(db);
    createBot(db, { id: "bot-a", name: "A" }, NOW);
    const events = (): number => int(db.prepare("SELECT count(*) AS n FROM events WHERE type = 'bot'").get() ?? {}, "n");
    const before = events();
    deleteBot(db, "bot-a", NOW, "k-del");
    deleteBot(db, "bot-a", NOW, "k-del");
    expect(events()).toBe(before + 1);
    let caught: unknown;
    try {
      deleteBot(db, "bot-a", NOW, "k-other");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MethodError);
    expect(caught).toMatchObject({ code: "not_found" });
  });

  it("refuses the same id after the database is opened again", () => {
    const file = tempDatabaseFile();
    const db = openDatabase(file);
    dbs.push(db);
    migrate(db);
    createBot(db, { id: "bot-a", name: "A" }, NOW);
    deleteBot(db, "bot-a", NOW, "k-del");
    dbs.splice(dbs.indexOf(db), 1);
    db.close();
    const again = openDatabase(file);
    dbs.push(again);
    migrate(again);
    const bots = (): number => int(again.prepare("SELECT count(*) AS n FROM bots WHERE id = ?").get("bot-a") ?? {}, "n");
    const events = (): number => int(again.prepare("SELECT count(*) AS n FROM events WHERE type = 'bot'").get() ?? {}, "n");
    expect(bots()).toBe(1);
    const before = events();
    let created: unknown;
    try {
      createBot(again, { id: "bot-a", name: "A" }, NOW);
    } catch (error) {
      created = error;
    }
    expect(created).toBeInstanceOf(MethodError);
    expect(created).toMatchObject({ code: "conflict" });
    expect(bots()).toBe(1);
    expect(events()).toBe(before);
    let removed: unknown;
    try {
      deleteBot(again, "bot-a", NOW, "k-del");
    } catch (error) {
      removed = error;
    }
    expect(removed).toBeInstanceOf(MethodError);
    expect(removed).toMatchObject({ code: "not_found" });
  });
});

describe("createBot", () => {
  it("takes the main conversation id from the client and refuses one that exists", () => {
    const db = openDatabase(tempDatabaseFile());
    dbs.push(db);
    migrate(db);
    const created = createBot(db, { id: "bot-a", name: "A", conversation: "conv-a" }, NOW);
    const again = createBot(db, { id: "bot-a", name: "A", conversation: "conv-a" }, NOW);
    expect(again).toEqual(created);
    expect(listBots(db).conversations).toMatchObject([{ id: "conv-a", bot: "bot-a", kind: "main", lastAt: null, preview: null }]);
    expect(int(db.prepare("SELECT count(*) AS n FROM events WHERE type = 'conversation'").get() ?? {}, "n")).toBe(1);
    expect(int(db.prepare("SELECT count(*) AS n FROM events WHERE type = 'bot'").get() ?? {}, "n")).toBe(1);
    expect(() => createBot(db, { id: "bot-b", name: "B", conversation: "conv-a" }, NOW)).toThrow(MethodError);
    expect(listBots(db).bots.map((bot) => bot.id)).toEqual(["bot-a"]);
  });
});
