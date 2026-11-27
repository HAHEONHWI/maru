import { afterEach, describe, expect, it } from "vitest";
import type { Message } from "@chaeyn/maru-protocol";
import { createBot, listBots } from "../bots/bots.js";
import { appendEvent, eventsAfter, migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import {
  CONVERSATION_PAGE_BEFORE_SQL,
  CONVERSATION_PAGE_NEWEST_SQL,
  insertMessage,
  PAGE_LIMIT,
  readConversationPage,
  type ReadPage,
} from "./messages.js";

afterEach(() => {
  removeTempDirs();
});

const NOW = "2026-01-02T03:04:05.000Z";

describe("conversation.read", () => {
  it("reads the newest page, then older pages, with no gap and no repeated row", () => {
    const db = openDatabase(tempDatabaseFile());
    try {
      migrate(db);
      db.prepare(
        `INSERT INTO accounts (
          id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
        ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
      ).run();
      createBot(db, { id: "bot-1", name: "Bot" }, NOW);
      const conversation = listBots(db).conversations[0];
      if (conversation === undefined) throw new Error("no conversation");
      const total = 120;
      for (let index = 1; index <= total; index += 1) {
        insertMessage(db, {
          id: `m-${String(index)}`,
          conversationId: conversation.id,
          kind: "user",
          authorBotId: null,
          turnId: null,
          text: `line ${String(index)}`,
          data: { attachments: [] },
          createdAt: NOW,
          unread: false,
        });
      }

      const pages: Message[][] = [];
      let before: number | undefined;
      let guard = 0;
      let more = true;
      while (more) {
        guard += 1;
        expect(guard).toBeLessThan(10);
        const page = readConversationPage(
          db,
          before === undefined
            ? { conversation: conversation.id, limit: 50 }
            : { conversation: conversation.id, before, limit: 50 },
        );
        expect(page.messages.length).toBeGreaterThan(0);
        expect(page.messages.length).toBeLessThanOrEqual(50);
        const seqs = page.messages.map((message) => message.seq);
        expect(seqs).toEqual([...seqs].sort((left, right) => left - right));
        pages.push(page.messages);
        before = page.messages[0]?.seq;
        more = page.more;
      }

      const chronological = pages.toReversed().flat();
      const seqs = chronological.map((message) => message.seq);
      expect(seqs).toEqual(Array.from({ length: total }, (_unused, index) => index + 1));
      expect(new Set(chronological.map((message) => message.id)).size).toBe(total);
      const newestFirst = pages[0]?.[0];
      const newestLast = pages[0]?.at(-1);
      expect(newestFirst?.kind === "user" ? newestFirst.text : "").toBe("line 71");
      expect(newestLast?.kind === "user" ? newestLast.text : "").toBe("line 120");
    } finally {
      db.close();
    }
  });

  it("shows a reply that lands during a read once", () => {
    const db = openDatabase(tempDatabaseFile());
    try {
      migrate(db);
      db.prepare(
        `INSERT INTO accounts (
          id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
        ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
      ).run();
      createBot(db, { id: "bot-1", name: "Bot" }, NOW);
      const conversation = listBots(db).conversations[0];
      if (conversation === undefined) throw new Error("no conversation");
      const user = insertMessage(db, {
        id: "msg-user",
        conversationId: conversation.id,
        kind: "user",
        authorBotId: null,
        turnId: null,
        text: "hello",
        data: { attachments: [] },
        createdAt: NOW,
        unread: false,
      });
      appendEvent(db, { type: "message", ref: user.id, createdAt: NOW });

      const during = readConversationPage(db, { conversation: conversation.id });
      expect(during.messages.map((message) => message.id)).toEqual(["msg-user"]);
      expect(during.more).toBe(false);

      const reply = insertMessage(db, {
        id: "msg-reply",
        conversationId: conversation.id,
        kind: "assistant",
        authorBotId: "bot-1",
        turnId: null,
        text: "one reply",
        data: { post: "reply", attachments: [], model: null },
        createdAt: NOW,
        unread: true,
      });
      const stored = appendEvent(db, { type: "message", ref: reply.id, createdAt: NOW });
      expect(stored.seq).toBeGreaterThan(during.eventSeq);

      const landed = apply(during, eventsAfter(db, during.eventSeq).map((event) => ({ seq: event.seq, ref: event.ref })));
      expect(landed.filter((id) => id === "msg-reply")).toEqual(["msg-reply"]);

      const after = readConversationPage(db, { conversation: conversation.id });
      expect(after.messages.map((message) => message.id)).toEqual(["msg-user", "msg-reply"]);
      expect(after.eventSeq).toBeGreaterThanOrEqual(stored.seq);
      const again = apply(after, eventsAfter(db, after.eventSeq).map((event) => ({ seq: event.seq, ref: event.ref })));
      expect(again.filter((id) => id === "msg-reply")).toEqual(["msg-reply"]);
      expect(PAGE_LIMIT).toBe(50);
    } finally {
      db.close();
    }
  });

  it("reads an older page through the conversation seq index", () => {
    const db = openDatabase(tempDatabaseFile());
    try {
      migrate(db);
      const newest = db.prepare(`EXPLAIN QUERY PLAN ${CONVERSATION_PAGE_NEWEST_SQL}`).all("conversation", 50);
      const older = db.prepare(`EXPLAIN QUERY PLAN ${CONVERSATION_PAGE_BEFORE_SQL}`).all("conversation", 40, 50);
      const plan = (rows: readonly Record<string, unknown>[]) => rows.map((row) => String(row.detail)).join("\n");
      expect(plan(newest)).toContain("conversation_id=?");
      expect(plan(newest)).not.toContain("SCAN messages");
      expect(plan(older)).toContain("seq<?");
      expect(plan(older)).not.toContain("SCAN messages");
    } finally {
      db.close();
    }
  });
});

function apply(page: ReadPage, later: readonly { readonly seq: number; readonly ref: string | null }[]): string[] {
  const ids = page.messages.map((message) => message.id);
  for (const event of later) {
    if (event.seq <= page.eventSeq || event.ref === null) continue;
    if (!ids.includes(event.ref)) ids.push(event.ref);
  }
  return ids;
}
