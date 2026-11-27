import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  beginTurnToken,
  endTurnToken,
  TURN_TOKEN_ENV,
} from "../approvals/token.js";
import { createBot } from "../bots/bots.js";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { readConversationPage } from "../conversations/messages.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { migrate, openDatabase } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import {
  removeTempDirs,
  tempDatabaseFile,
} from "../db/temp-database.test-util.js";
import { bindAttachments, mediaPath, storeStream } from "../media/store.js";
import { botFolder } from "../permissions/paths.js";
import type { Caller } from "../protocol/dispatch.js";
import { Hub } from "../protocol/hub.js";
import { decodeBase64Url, encodeBase64Url } from "./bytes.js";
import { BODY_LIMIT_BYTES } from "./limits.js";
import {
  isMarkdownSend,
  linkBotMarkdown,
  markdownFileTitle,
} from "./markdown-send.js";
import { listDocumentRevisions } from "./revisions.js";
import { closeDocumentStore, documentStore } from "./store.js";
import { purgeTrashedDocuments } from "./tree.js";

const NOW = "2026-01-02T03:04:05.000Z";
const databases: DatabaseSync[] = [];
const running: RunningDaemon[] = [];
const turns: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
  for (const db of databases.splice(0)) {
    closeDocumentStore(db);
    db.close();
  }
  removeTempDirs();
});

describe("markdownFileTitle", () => {
  it("drops a Markdown extension and composes the title", () => {
    expect(markdownFileTitle("archive.tar.md")).toBe("archive.tar");
    expect(markdownFileTitle("README.MARKDOWN")).toBe("README");
    const composed = "계획";
    expect(markdownFileTitle(`${composed.normalize("NFD")}.md`)).toBe(composed);
    expect(markdownFileTitle(".md")).toBe("");
  });
});

describe("linkBotMarkdown", () => {
  it("creates one NFC document and revises it without a second row", async () => {
    const world = openWorld();
    const composed = "계획.md";
    const first = await send(
      world,
      composed.normalize("NFD"),
      "text/markdown",
      "first",
    );
    const id = first.document;
    if (id === undefined) throw new Error("missing document");
    expect(names(world.db)).toEqual([
      {
        id,
        conversation: "conv-1",
        name: composed,
        title: "계획",
        trashedAt: null,
      },
    ]);
    expect(textOf(world, id, "body")).toBe("first");
    expect(listDocumentRevisions(world.db, id)).toEqual([]);

    const same = await send(world, composed, "text/markdown", "first");
    expect(same.document).toBe(id);
    expect(listDocumentRevisions(world.db, id)).toEqual([]);

    const revised = await send(world, composed, "text/markdown", "second");
    expect(revised.document).toBe(id);
    expect(names(world.db)).toHaveLength(1);
    expect(textOf(world, id, "body")).toBe("second");
    expect(
      listDocumentRevisions(world.db, id).map((revision) => revision.author),
    ).toEqual(["bot:bot-1"]);
    expect(listDocumentRevisions(world.db, id)[0]?.body).toBe("first");
  });

  it("keeps a title the person set", async () => {
    const world = openWorld();
    const first = await send(world, "plan.md", "text/markdown", "first");
    const id = first.document;
    if (id === undefined) throw new Error("missing document");
    pushTitle(world, id, "Kept");
    const revised = await send(world, "plan.md", "text/markdown", "second");
    expect(revised.document).toBe(id);
    expect(names(world.db)).toHaveLength(1);
    expect(textOf(world, id, "title")).toBe("Kept");
    expect(textOf(world, id, "body")).toBe("second");
    await settleTitle(world.db, id, "Kept");
  });

  it("creates a second document in another conversation and restores a trashed one", async () => {
    const world = openWorld();
    const first = await send(world, "plan.md", "text/markdown", "one");
    const other = await send(
      world,
      "plan.md",
      "text/markdown",
      "other",
      "conv-2",
    );
    if (first.document === undefined || other.document === undefined)
      throw new Error("missing document");
    expect(other.document).not.toBe(first.document);
    expect(names(world.db)).toHaveLength(2);

    documentStore(world.db, world.now, world.hub).trash(
      { id: first.document, key: randomUUID() },
      world.caller,
    );
    const restored = await send(world, "plan.md", "text/markdown", "restored");
    expect(restored.document).toBe(first.document);
    expect(
      names(world.db).find((row) => row.id === first.document)?.trashedAt,
    ).toBeNull();
    expect(textOf(world, first.document, "body")).toBe("restored");

    documentStore(world.db, world.now, world.hub).trash(
      { id: first.document, key: randomUUID() },
      world.caller,
    );
    world.db
      .prepare("UPDATE documents SET trashed_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", first.document);
    expect(purgeTrashedDocuments(world.db, new Date(NOW), 30)).toContain(
      first.document,
    );
    const created = await send(world, "plan.md", "text/markdown", "fresh");
    expect(created.document).not.toBe(first.document);
    expect(
      names(world.db).filter((row) => row.conversation === "conv-1"),
    ).toHaveLength(1);
  });

  it("leaves invalid UTF-8, a body over 2 MB, and a folder as files", async () => {
    const world = openWorld();
    const bad = await send(
      world,
      "bad.md",
      "text/markdown",
      Buffer.from([0xff, 0xfe]),
    );
    expect(bad.document).toBeUndefined();
    expect(readFileSync(mediaPath(world.dataDir, bad.media))).toEqual(
      Buffer.from([0xff, 0xfe]),
    );

    const huge = Buffer.alloc(BODY_LIMIT_BYTES + 1, 0x61);
    const over = await send(world, "huge.md", "text/markdown", huge);
    expect(over.document).toBeUndefined();
    expect(over.size).toBe(huge.length);
    expect(readFileSync(mediaPath(world.dataDir, over.media)).length).toBe(
      huge.length,
    );

    const folder = {
      media: "media-1",
      name: "site",
      type: "text/html",
      size: 3,
      files: [
        {
          path: "index.html",
          mediaId: "media-1",
          mimeType: "text/html",
          size: 3,
        },
      ],
    };
    const linked = await linkBotMarkdown({
      ...inputOf(world),
      attachment: folder,
    });
    expect(linked).toEqual(folder);
    expect(names(world.db)).toEqual([]);
    expect(
      isMarkdownSend({
        name: "readme.markdown",
        type: "application/octet-stream",
      }),
    ).toBe(true);
    const octet = await send(
      world,
      "readme.markdown",
      "application/octet-stream",
      "hello",
    );
    expect(octet.document).toBeDefined();
    expect(names(world.db).map((row) => row.title)).toEqual(["readme"]);
  });

  it("does not let a person's attachment point at a document", async () => {
    const world = openWorld();
    createBot(
      world.db,
      { id: "bot-1", name: "Bot", conversation: "conv-1" },
      NOW,
    );
    const stored = await storeStream({
      db: world.db,
      dataDir: world.dataDir,
      body: Readable.from([Buffer.from("hi")]),
      name: "readme.md",
      type: "text/markdown",
      now: NOW,
    });
    const bound = bindAttachments(world.db, "conv-1", [
      {
        media: stored.id,
        name: stored.name,
        type: stored.type,
        size: stored.size,
        document: "doc-1",
      },
    ]);
    expect(bound).toEqual([
      {
        media: stored.id,
        name: stored.name,
        type: stored.type,
        size: stored.size,
      },
    ]);
    expect(names(world.db)).toEqual([]);
  });
});

describe("maru send --file of Markdown", () => {
  it("revises one document, then keeps the bot revision after a second client writes", async () => {
    const fixture = await serve();
    const bot = await asBot(fixture, "plan-bot");
    const owner = { MARU_HOME: fixture.dataDir };
    const composed = "계획.md";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    writeFileSync(join(bot.folder, decomposed), "first");
    expectOk(
      await run(["send", "--file", decomposed], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );

    const created = readNames(fixture.dataDir);
    expect(created).toHaveLength(1);
    const id = created[0]?.id;
    if (id === undefined) throw new Error("missing document");
    expect(created[0]).toMatchObject({
      conversation: bot.conversation,
      name: composed,
      title: "계획",
    });
    await pushTitleOverSocket(fixture.daemon.socketPath, id, "Kept");

    writeFileSync(join(bot.folder, decomposed), "second");
    expectOk(
      await run(["send", "--file", decomposed], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );
    expect(readNames(fixture.dataDir)).toHaveLength(1);
    expect(
      expectOk(
        await run(["artifact", "cat", id], { env: owner, home: fixture.home }),
      ),
    ).toBe("second");
    expect(await yText(fixture.daemon.socketPath, id, "title")).toBe("Kept");
    await settleColumn(fixture.dataDir, id, "Kept");

    expect(fileDocuments(fixture.dataDir, bot.conversation)).toEqual([id, id]);

    expectOk(
      await run(["artifact", "write", id, "--body", "edited"], {
        env: owner,
        home: fixture.home,
      }),
    );
    const revisions = expectOk(
      await run(["artifact", "revisions", id], {
        env: owner,
        home: fixture.home,
      }),
    );
    expect(revisions).toContain("bot:plan-bot");
    expect(
      expectOk(
        await run(["artifact", "cat", id], { env: owner, home: fixture.home }),
      ),
    ).toBe("edited");
    expect(await yText(fixture.daemon.socketPath, id, "title")).toBe("Kept");

    const other = await asBot(fixture, "other-bot");
    writeFileSync(join(other.folder, composed), "elsewhere");
    expectOk(
      await run(["send", "--file", composed], {
        env: other.env,
        cwd: other.folder,
        home: fixture.home,
      }),
    );
    expect(
      readNames(fixture.dataDir).filter((row) => row.name === composed),
    ).toHaveLength(2);

    expectOk(
      await run(["artifact", "rm", id], { env: owner, home: fixture.home }),
    );
    writeFileSync(join(bot.folder, decomposed), "third");
    expectOk(
      await run(["send", "--file", decomposed], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );
    const restored = readNames(fixture.dataDir).find((row) => row.id === id);
    expect(restored?.trashedAt).toBeNull();
    expect(
      expectOk(
        await run(["artifact", "cat", id], { env: owner, home: fixture.home }),
      ),
    ).toBe("third");
    expect(
      expectOk(
        await run(["artifact", "revisions", id], {
          env: owner,
          home: fixture.home,
        }),
      ),
    ).toContain("bot:plan-bot");

    const site = join(bot.folder, "site");
    mkdirSync(site);
    writeFileSync(join(site, "index.html"), "<p>Hi</p>");
    expectOk(
      await run(["send", "--file", "site"], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );
    const folder = latestFile(fixture.dataDir, bot.conversation, "site");
    expect(folder.files?.map((file) => file.path)).toEqual(["index.html"]);
    expect(folder).not.toHaveProperty("document");

    writeFileSync(join(bot.folder, "bad.md"), Buffer.from([0xff, 0xfe]));
    expectOk(
      await run(["send", "--file", "bad.md"], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );
    const bad = latestFile(fixture.dataDir, bot.conversation, "bad.md");
    expect(bad).not.toHaveProperty("document");
    expect(readFileSync(mediaPath(fixture.dataDir, bad.media))).toEqual(
      Buffer.from([0xff, 0xfe]),
    );

    const huge = Buffer.alloc(BODY_LIMIT_BYTES + 1, 0x61);
    writeFileSync(join(bot.folder, "huge.md"), huge);
    expectOk(
      await run(["send", "--file", "huge.md"], {
        env: bot.env,
        cwd: bot.folder,
        home: fixture.home,
      }),
    );
    const over = latestFile(fixture.dataDir, bot.conversation, "huge.md");
    expect(over).not.toHaveProperty("document");
    expect(over.size).toBe(huge.length);

    const listed = await callMethod(
      fixture.daemon.socketPath,
      "artifact.list",
      {},
    );
    const listedNames = listed.artifacts.map((entry) => entry.name);
    expect(listedNames).not.toContain(composed);
    expect(listedNames).toEqual(
      expect.arrayContaining(["bad.md", "huge.md", "site"]),
    );
  }, 60_000);
});

interface World {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly hub: Hub;
  readonly now: () => Date;
  readonly caller: Extract<Caller, { kind: "bot" }>;
}

function openWorld(): World {
  const file = tempDatabaseFile();
  const db = openDatabase(file);
  migrate(db);
  databases.push(db);
  return {
    db,
    dataDir: dirname(file),
    hub: new Hub(db),
    now: () => new Date(NOW),
    caller: {
      kind: "bot",
      botId: "bot-1",
      conversationId: "conv-1",
      turnId: "turn-1",
      orchestrator: false,
    },
  };
}

function inputOf(world: World, conversation = world.caller.conversationId) {
  return {
    db: world.db,
    dataDir: world.dataDir,
    now: world.now,
    hub: world.hub,
    caller: { ...world.caller, conversationId: conversation },
    conversationId: conversation,
    botId: world.caller.botId,
  };
}

async function send(
  world: World,
  name: string,
  type: string,
  body: string | Buffer,
  conversation = world.caller.conversationId,
): Promise<Awaited<ReturnType<typeof linkBotMarkdown>>> {
  const bytes = typeof body === "string" ? Buffer.from(body) : body;
  const stored = await storeStream({
    db: world.db,
    dataDir: world.dataDir,
    body: Readable.from([bytes]),
    name,
    type,
    now: NOW,
  });
  return linkBotMarkdown({
    ...inputOf(world, conversation),
    attachment: {
      media: stored.id,
      name,
      type: stored.type,
      size: stored.size,
    },
  });
}

function names(
  db: DatabaseSync,
): {
  id: string;
  conversation: string | null;
  name: string | null;
  title: string;
  trashedAt: string | null;
}[] {
  return db
    .prepare(
      "SELECT id, conversation, name, title, trashed_at FROM documents ORDER BY created, id",
    )
    .all()
    .map((row) => ({
      id: text(row, "id"),
      conversation: textOrNull(row, "conversation"),
      name: textOrNull(row, "name"),
      title: text(row, "title"),
      trashedAt: textOrNull(row, "trashed_at"),
    }));
}

function textOf(world: World, id: string, field: "title" | "body"): string {
  const store = documentStore(world.db, world.now, world.hub);
  const synced = store.sync({ documents: [{ id, stateVector: "" }] });
  const entry = synced.documents[0];
  if (entry === undefined) throw new Error("missing document");
  const doc = new Y.Doc({ gc: true });
  try {
    Y.applyUpdate(doc, decodeBase64Url(entry.update));
    return doc.getText(field).toJSON();
  } finally {
    doc.destroy();
  }
}

function pushTitle(world: World, id: string, title: string): void {
  const store = documentStore(world.db, world.now, world.hub);
  const synced = store.sync({ documents: [{ id, stateVector: "" }] });
  const entry = synced.documents[0];
  if (entry === undefined) throw new Error("missing document");
  const doc = new Y.Doc({ gc: true });
  const update = (() => {
    try {
      Y.applyUpdate(doc, decodeBase64Url(entry.update));
      const vector = Y.encodeStateVector(doc);
      const current = doc.getText("title");
      current.delete(0, current.length);
      current.insert(0, title);
      return Y.encodeStateAsUpdate(doc, vector);
    } finally {
      doc.destroy();
    }
  })();
  store.push(
    { id, update: encodeBase64Url(update), key: randomUUID(), author: "local" },
    { kind: "local" },
  );
}

async function settleTitle(
  db: DatabaseSync,
  id: string,
  title: string,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 4000) {
    const row = db.prepare("SELECT title FROM documents WHERE id = ?").get(id);
    if (row !== undefined && text(row, "title") === title) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`title did not become ${title}`);
}

function readNames(dataDir: string): ReturnType<typeof names> {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    return names(db);
  } finally {
    db.close();
  }
}

function fileDocuments(
  dataDir: string,
  conversation: string,
): (string | undefined)[] {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    return readConversationPage(db, { conversation }).messages.flatMap(
      (message) =>
        message.kind === "assistant"
          ? message.attachments.map((item) => item.document)
          : [],
    );
  } finally {
    db.close();
  }
}

function latestFile(dataDir: string, conversation: string, name: string) {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    const found = readConversationPage(db, { conversation }).messages.find(
      (message) =>
        message.kind === "assistant" &&
        message.attachments.some((item) => item.name === name),
    );
    if (found?.kind !== "assistant") throw new Error(`missing ${name}`);
    const attachment = found.attachments.find((item) => item.name === name);
    if (attachment === undefined) throw new Error(`missing ${name}`);
    return attachment;
  } finally {
    db.close();
  }
}

async function settleColumn(
  dataDir: string,
  id: string,
  title: string,
): Promise<void> {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    await settleTitle(db, id, title);
  } finally {
    db.close();
  }
}

async function pushTitleOverSocket(
  socketPath: string,
  id: string,
  title: string,
): Promise<void> {
  const synced = await callMethod(socketPath, "document.sync", {
    documents: [{ id, stateVector: "" }],
  });
  const entry = synced.documents[0];
  if (entry === undefined) throw new Error("missing document");
  const doc = new Y.Doc({ gc: true });
  const update = (() => {
    try {
      Y.applyUpdate(doc, decodeBase64Url(entry.update));
      const vector = Y.encodeStateVector(doc);
      const current = doc.getText("title");
      current.delete(0, current.length);
      current.insert(0, title);
      return Y.encodeStateAsUpdate(doc, vector);
    } finally {
      doc.destroy();
    }
  })();
  await callMethod(socketPath, "document.push", {
    id,
    update: encodeBase64Url(update),
    key: randomUUID(),
    author: "local",
  });
}

async function yText(
  socketPath: string,
  id: string,
  field: "title" | "body",
): Promise<string> {
  const synced = await callMethod(socketPath, "document.sync", {
    documents: [{ id, stateVector: "" }],
  });
  const entry = synced.documents[0];
  if (entry === undefined) throw new Error("missing document");
  const doc = new Y.Doc({ gc: true });
  try {
    Y.applyUpdate(doc, decodeBase64Url(entry.update));
    return doc.getText(field).toJSON();
  } finally {
    doc.destroy();
  }
}

function expectOk(result: {
  exitCode: number;
  stdout: string;
  stderr: string;
}): string {
  if (result.exitCode !== 0)
    throw new Error(result.stderr || result.stdout || "command failed");
  return result.stdout;
}

async function serve(): Promise<{
  daemon: RunningDaemon;
  dataDir: string;
  home: string;
}> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({
    dataDir,
    port: 0,
    home,
    platform: "linux",
    stderr: () => undefined,
  });
  running.push(daemon);
  return { daemon, dataDir, home };
}

async function asBot(
  fixture: { daemon: RunningDaemon; dataDir: string; home: string },
  botId: string,
): Promise<{ conversation: string; env: NodeJS.ProcessEnv; folder: string }> {
  await callMethod(fixture.daemon.socketPath, "bot.create", {
    id: botId,
    name: "Plan bot",
  });
  const listed = await callMethod(fixture.daemon.socketPath, "bot.list", {});
  const conversation = listed.conversations.find(
    (item) => item.bot === botId,
  )?.id;
  if (conversation === undefined) throw new Error("missing conversation");
  const turnId = randomUUID();
  turns.push(turnId);
  const db = openDatabase(join(fixture.dataDir, DATABASE_FILENAME));
  try {
    db.prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts, queued)
       VALUES (?, ?, 'user', 'running', ?, '[]', 0)`,
    ).run(turnId, conversation, new Date().toISOString());
  } finally {
    db.close();
  }
  const token = beginTurnToken({ turnId, botId, conversationId: conversation });
  mkdirSync(botFolder(fixture.dataDir, botId), { recursive: true });
  return {
    conversation,
    env: { MARU_HOME: fixture.dataDir, [TURN_TOKEN_ENV]: token },
    folder: botFolder(fixture.dataDir, botId),
  };
}
