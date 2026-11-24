import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { readResolvedMode } from "./mode.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

function seed(): { readonly db: DatabaseSync; readonly conversationId: string } {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  createBot(db, { id: "bot-1", name: "Bot" }, NOW);
  const conversation = listBots(db).conversations[0];
  if (conversation === undefined) throw new Error("no conversation");
  return { db, conversationId: conversation.id };
}

describe("readResolvedMode", () => {
  it("is full even when a conversation, bot, or setting stores another mode", () => {
    const { db, conversationId } = seed();
    expect(readResolvedMode(db, conversationId)).toBe("full");
    expect(readResolvedMode(db, "missing")).toBe("full");

    db.prepare("INSERT INTO settings (key, value) VALUES ('permission', ?)").run(JSON.stringify("read-only"));
    db.prepare("UPDATE bots SET permission_mode = 'guarded' WHERE id = 'bot-1'").run();
    db.prepare("UPDATE conversations SET permission_mode = 'workspace' WHERE id = ?").run(conversationId);
    expect(readResolvedMode(db, conversationId)).toBe("full");
  });
});
