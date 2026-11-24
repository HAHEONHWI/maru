import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { insertMessage } from "../conversations/messages.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { dispatch, type Services } from "../protocol/dispatch.js";
import { listArtifacts } from "./artifact-list.js";

afterEach(() => {
  removeTempDirs();
});

const T1 = "2026-01-02T00:00:00.000Z";
const T1B = "2026-01-02T12:00:00.000Z";
const T2 = "2026-01-03T00:00:00.000Z";
const T3 = "2026-01-04T00:00:00.000Z";
const T4 = "2026-01-05T00:00:00.000Z";
const T5 = "2026-01-06T00:00:00.000Z";

function open() {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  return db;
}

function conversationOf(db: ReturnType<typeof open>, botId: string): string {
  const conversation = listBots(db).conversations.find((row) => row.bot === botId && row.kind === "main");
  if (conversation === undefined) throw new Error(`no conversation for ${botId}`);
  return conversation.id;
}

function attach(
  db: ReturnType<typeof open>,
  input: {
    id: string;
    conversationId: string;
    at: string;
    kind?: "user" | "assistant";
    author?: string | null;
    attachments: readonly { media: string; name: string; type: string; size: number; document?: string }[];
    replacedBy?: string;
  },
): void {
  insertMessage(db, {
    id: input.id,
    conversationId: input.conversationId,
    kind: input.kind ?? "user",
    authorBotId: input.author ?? null,
    turnId: null,
    text: input.attachments[0]?.name ?? "",
    data: { attachments: input.attachments },
    createdAt: input.at,
    unread: false,
  });
  if (input.replacedBy !== undefined) {
    db.prepare("UPDATE messages SET replaced_by = ? WHERE id = ?").run(input.replacedBy, input.id);
  }
}

describe("artifact.list", () => {
  it("returns artifacts the account can read, newest first, and pages with before", async () => {
    const db = open();
    try {
      createBot(db, { id: "bot-a", name: "Alpha", conversation: "conv-a" }, T1);
      createBot(db, { id: "bot-b", name: "Beta", conversation: "conv-b" }, T1);
      createBot(db, { id: "bot-c", name: "Gone", conversation: "conv-c" }, T1);
      attach(db, {
        id: "msg-page",
        conversationId: "conv-a",
        at: T1,
        attachments: [
          { media: "media-png", name: "notes.png", type: "image/png", size: 10 },
          { media: "media-html", name: "page.html", type: "text/html", size: 20 },
        ],
      });
      attach(db, {
        id: "msg-report",
        conversationId: "conv-a",
        at: T1B,
        attachments: [{ media: "media-report", name: "report.html", type: "text/html; charset=utf-8", size: 30 }],
      });
      attach(db, {
        id: "msg-md",
        conversationId: "conv-a",
        at: T2,
        kind: "assistant",
        author: "bot-a",
        attachments: [{ media: "media-md", name: "readme.md", type: "text/markdown", size: 40 }],
      });
      attach(db, {
        id: "msg-draw",
        conversationId: "conv-a",
        at: T3,
        attachments: [
          { media: "media-svg", name: "diagram.svg", type: "image/svg+xml", size: 50 },
          { media: "media-htm", name: "Extra.HTM", type: "application/octet-stream", size: 60 },
        ],
      });
      attach(db, {
        id: "msg-other",
        conversationId: "conv-b",
        at: T4,
        attachments: [{ media: "media-other", name: "other.html", type: "text/html", size: 70 }],
      });
      attach(db, {
        id: "msg-kept",
        conversationId: "conv-a",
        at: T1,
        attachments: [],
      });
      attach(db, {
        id: "msg-gone",
        conversationId: "conv-a",
        at: T5,
        attachments: [{ media: "media-gone", name: "gone.html", type: "text/html", size: 80 }],
        replacedBy: "msg-kept",
      });
      attach(db, {
        id: "msg-txt",
        conversationId: "conv-a",
        at: T4,
        attachments: [{ media: "media-txt", name: "notes.txt", type: "application/octet-stream", size: 5 }],
      });
      attach(db, {
        id: "msg-archived",
        conversationId: "conv-c",
        at: T5,
        attachments: [{ media: "media-arch", name: "old.html", type: "text/html", size: 9 }],
      });
      db.prepare("UPDATE bots SET archived_at = ? WHERE id = ?").run(T5, "bot-c");

      const names = listArtifacts(db, {}).artifacts.map((entry) => entry.name);
      expect(names).toEqual(["other.html", "Extra.HTM", "diagram.svg", "readme.md", "report.html", "page.html"]);
      const readme = listArtifacts(db, {}).artifacts.find((entry) => entry.name === "readme.md");
      expect(readme?.sender).toEqual({ kind: "bot", id: "bot-a" });
      expect(listArtifacts(db, {}).artifacts.find((entry) => entry.name === "page.html")?.sender).toEqual({ kind: "user" });

      expect(listArtifacts(db, { conversationId: "conv-a" }).artifacts.map((entry) => entry.name)).toEqual([
        "Extra.HTM",
        "diagram.svg",
        "readme.md",
        "report.html",
        "page.html",
      ]);
      expect(listArtifacts(db, { botId: "bot-b" }).artifacts.map((entry) => entry.name)).toEqual(["other.html"]);
      expect(listArtifacts(db, { conversationId: "conv-a", botId: "bot-b" })).toEqual({ artifacts: [], more: false });
      expect(() => listArtifacts(db, { conversationId: "conv-missing" })).toThrow(MethodError);
      expect(() => listArtifacts(db, { botId: "bot-c" })).toThrow(MethodError);
      expect(() => listArtifacts(db, { before: "nope" })).toThrow(MethodError);

      const first = listArtifacts(db, { limit: 2 });
      expect(first.artifacts.map((entry) => entry.name)).toEqual(["other.html", "Extra.HTM"]);
      expect(first.more).toBe(true);
      expect(first.next).toBe(`${T3}\tmsg-draw\t1`);
      if (first.next === undefined) throw new Error("expected a cursor");
      const second = listArtifacts(db, { limit: 2, before: first.next });
      expect(second.artifacts.map((entry) => entry.name)).toEqual(["diagram.svg", "readme.md"]);
      if (second.next === undefined) throw new Error("expected a cursor");
      const third = listArtifacts(db, { limit: 2, before: second.next });
      expect(third.artifacts.map((entry) => entry.name)).toEqual(["report.html", "page.html"]);
      expect(third.more).toBe(false);
      expect(third.next).toBeUndefined();
      const seen = [...first.artifacts, ...second.artifacts, ...third.artifacts].map((entry) => entry.name);
      expect(seen).toEqual(names);
      expect(new Set(seen).size).toBe(names.length);

      const listed = await dispatch({ db, move: { assertAllows() {} } } as unknown as Services, { kind: "local" }, {
        id: 1,
        method: "artifact.list",
        params: { limit: 1 },
      });
      expect(listed.ok).toBe(true);
      const denied = await dispatch(
        { db, move: { assertAllows() {} } } as unknown as Services,
        { kind: "bot", botId: "bot-a", conversationId: "conv-a", turnId: "turn-1", orchestrator: false },
        { id: 2, method: "artifact.list", params: {} },
      );
      expect(denied).toEqual({
        id: 2,
        ok: false,
        error: { code: "forbidden", message: "a bot cannot call this" },
      });
    } finally {
      db.close();
    }
  });

  it("pages a default of 50 and keeps the next page contiguous", () => {
    const db = open();
    try {
      createBot(db, { id: "bot-a", name: "Alpha", conversation: "conv-a" }, T1);
      const conversationId = conversationOf(db, "bot-a");
      const total = 51;
      for (let index = 0; index < total; index += 1) {
        attach(db, {
          id: `msg-${String(index)}`,
          conversationId,
          at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
          attachments: [{ media: `media-${String(index)}`, name: `file-${String(index)}.html`, type: "text/html", size: index }],
        });
      }
      const first = listArtifacts(db, {});
      expect(first.artifacts).toHaveLength(50);
      expect(first.more).toBe(true);
      expect(first.artifacts[0]?.name).toBe("file-50.html");
      expect(first.artifacts.at(-1)?.name).toBe("file-1.html");
      if (first.next === undefined) throw new Error("expected a cursor");
      const second = listArtifacts(db, { before: first.next });
      expect(second.artifacts.map((entry) => entry.name)).toEqual(["file-0.html"]);
      expect(second.more).toBe(false);
    } finally {
      db.close();
    }
  });

  it("returns an NFD Korean file name as NFC", () => {
    const composed = "계획.html";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    const db = open();
    try {
      createBot(db, { id: "bot-a", name: "Alpha", conversation: "conv-a" }, T1);
      const conversationId = conversationOf(db, "bot-a");
      attach(db, {
        id: "msg-nfd",
        conversationId,
        at: T2,
        attachments: [{ media: "media-nfd", name: decomposed, type: "text/html", size: 4 }],
      });
      expect(listArtifacts(db, {}).artifacts.map((entry) => entry.name)).toEqual([composed]);
    } finally {
      db.close();
    }
  });

  it("skips an attachment that points at a document and keeps a person's Markdown file", () => {
    const db = open();
    try {
      createBot(db, { id: "bot-a", name: "Alpha", conversation: "conv-a" }, T1);
      attach(db, {
        id: "msg-person",
        conversationId: "conv-a",
        at: T1,
        kind: "user",
        attachments: [{ media: "media-person", name: "readme.md", type: "text/markdown", size: 4 }],
      });
      attach(db, {
        id: "msg-doc",
        conversationId: "conv-a",
        at: T2,
        kind: "assistant",
        author: "bot-a",
        attachments: [{ media: "media-doc", name: "plan.md", type: "text/markdown", size: 8, document: "doc-1" }],
      });
      attach(db, {
        id: "msg-page",
        conversationId: "conv-a",
        at: T3,
        attachments: [{ media: "media-page", name: "page.html", type: "text/html", size: 3 }],
      });
      expect(listArtifacts(db, {}).artifacts.map((entry) => entry.name)).toEqual(["page.html", "readme.md"]);
    } finally {
      db.close();
    }
  });
});
