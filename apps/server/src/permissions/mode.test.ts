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
  it("uses conversation, then the bot, then the permission setting, then guarded", () => {
    const { db, conversationId } = seed();
    expect(readResolvedMode(db, conversationId)).toBe("guarded");
    expect(readResolvedMode(db, "missing")).toBe("guarded");

    db.prepare("INSERT INTO settings (key, value) VALUES ('permission', ?)").run(JSON.stringify("full"));
    expect(readResolvedMode(db, conversationId)).toBe("full");

    db.prepare("UPDATE bots SET permission_mode = 'read-only' WHERE id = 'bot-1'").run();
    expect(readResolvedMode(db, conversationId)).toBe("read-only");

    db.prepare("UPDATE conversations SET permission_mode = 'workspace' WHERE id = ?").run(conversationId);
    expect(readResolvedMode(db, conversationId)).toBe("workspace");
  });

  it("ignores a settings value that is not a mode string", () => {
    const { db, conversationId } = seed();
    db.prepare("INSERT INTO settings (key, value) VALUES ('permission', ?)").run(JSON.stringify({ mode: "full" }));
    expect(readResolvedMode(db, conversationId)).toBe("guarded");
    db.prepare("UPDATE settings SET value = ? WHERE key = 'permission'").run(JSON.stringify("nope"));
    expect(readResolvedMode(db, conversationId)).toBe("guarded");
  });
});
