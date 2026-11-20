import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { listQueue, readQueue } from "./queue.js";
import { eventsAfter, migrate, openDatabase } from "../db/database.js";
import { text } from "../db/rows.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import {
  Cancelled,
  type FailureClass,
  type ModelEvent,
  type ModelRequest,
  type Provider,
  type ProviderAccount,
  type Stop,
} from "../providers/index.js";
import type { SecretStore } from "../secrets/store.js";
import { renderEvent } from "../protocol/events.js";
import { Hub } from "../protocol/hub.js";
import { sendConversation, type LoopHost } from "../loop/engine.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];
const gates: { release: () => void }[] = [];

afterEach(() => {
  for (const gate of gates.splice(0)) gate.release();
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

describe("conversation queue", () => {
  it("lists waiting user turns in run order while a turn runs", async () => {
    const db = open();
    const { conversationId } = seed(db);
    const hold = gate();
    const host = makeHost(db, providerOf({
      wire: "messages",
      stream: async function* (request) {
        const row = db
          .prepare(
            `SELECT m.text AS text FROM turns t JOIN messages m ON m.turn_id = t.id AND m.kind = 'user'
             WHERE t.status = 'running' AND t.queued = 0`,
          )
          .get();
        const mine = row === undefined ? "" : text(row, "text");
        if (mine === "one") {
          await hold.promise;
          if (request.signal?.aborted) throw new Cancelled();
        }
        yield* answer(`re ${mine}`);
      },
    }));
    const first = sendConversation(host, { conversation: conversationId, id: "msg-1", text: "one" });
    await running(db, first.turn);
    const second = sendConversation(host, { conversation: conversationId, id: "msg-2", text: "two" });
    const third = sendConversation(host, { conversation: conversationId, id: "msg-3", text: "three" });

    const items = readQueue(db, { conversation: conversationId }).items;

    expect(items.map((item) => [item.turn, item.text, item.position])).toEqual([
      [second.turn, "two", 0],
      [third.turn, "three", 1],
    ]);
    expect(items[0]?.message).toBe("msg-2");
    expect(items[0]?.createdAt).toBe(NOW);
    expect(items[0]?.editedAt).toBeNull();
    expect(items[0]?.attachments).toEqual([]);
    hold.release();
    await settled(db, third.turn);
  });

  it("shrinks the list as queued turns start and stores a queue event", async () => {
    const db = open();
    const { conversationId } = seed(db);
    const firstHold = gate();
    const secondHold = gate();
    const host = makeHost(db, providerOf({
      wire: "messages",
      stream: async function* (request) {
        const row = db
          .prepare(
            `SELECT m.text AS text FROM turns t JOIN messages m ON m.turn_id = t.id AND m.kind = 'user'
             WHERE t.status = 'running' AND t.queued = 0`,
          )
          .get();
        const mine = row === undefined ? "" : text(row, "text");
        if (mine === "one") {
          await firstHold.promise;
          if (request.signal?.aborted) throw new Cancelled();
        }
        if (mine === "two") {
          await secondHold.promise;
          if (request.signal?.aborted) throw new Cancelled();
        }
        yield* answer(`re ${mine}`);
      },
    }));
    const first = sendConversation(host, { conversation: conversationId, id: "msg-1", text: "one" });
    await running(db, first.turn);
    const second = sendConversation(host, { conversation: conversationId, id: "msg-2", text: "two" });
    sendConversation(host, { conversation: conversationId, id: "msg-3", text: "three" });
    expect(listQueue(db, conversationId)).toHaveLength(2);

    firstHold.release();
    await until(() => listQueue(db, conversationId).length === 1, "the queue did not shrink");

    const remaining = listQueue(db, conversationId);
    expect(remaining.map((item) => item.text)).toEqual(["three"]);
    expect(remaining[0]?.position).toBe(0);

    const stored = eventsAfter(db, 0).filter((event) => event.type === "queue");
    expect(stored.length).toBeGreaterThanOrEqual(2);
    const last = stored[stored.length - 1];
    if (last === undefined) throw new Error("no queue event");
    expect(last.ref).toBe(conversationId);
    const frame = renderEvent(db, last);
    expect(frame?.event).toBe("conversation.queue");
    expect(frame?.data).toEqual({ conversation: conversationId, items: remaining });

    secondHold.release();
    await settled(db, second.turn);
    expect(listQueue(db, conversationId)).toEqual([]);
  });
});

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  return db;
}

function seed(db: DatabaseSync): { conversationId: string } {
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  createBot(db, { id: "bot-1", name: "Bot", chain: [{ account: "acct-1", model: "model-a" }] }, NOW);
  const conversation = listBots(db).conversations[0];
  if (conversation === undefined) throw new Error("no conversation");
  return { conversationId: conversation.id };
}

function makeHost(db: DatabaseSync, fake: Provider): LoopHost {
  const hub = new Hub(db);
  return {
    db,
    hub,
    secrets: memorySecrets({ "acct-1": "test-key" }),
    fetch: () => Promise.reject(new Error("fetch was not used")),
    now: () => new Date(NOW),
    wait: () => Promise.resolve(),
    loadProvider: () =>
      Promise.resolve({
        provider: fake,
        account: {
          id: "acct-1",
          provider: "anthropic",
          wire: fake.wire,
          baseUrl: "https://example.test/v1",
          apiKey: "test-key",
        } satisfies ProviderAccount,
      }),
    tools: [{ name: "search", description: "Look things up", parameters: { type: "object" } }],
  };
}

function memorySecrets(values: Readonly<Record<string, string>>): SecretStore {
  const map = new Map(Object.entries(values));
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

interface Scripted {
  readonly wire: "messages" | "responses";
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
}

function providerOf(script: Scripted): Provider {
  return {
    wire: script.wire,
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream: (request) => script.stream(request),
    classify: (): FailureClass => ({ failure: "server_error", action: "stop", retryAfterSeconds: null, message: "boom" }),
  };
}

function answer(body: string): AsyncIterable<ModelEvent> {
  return events([{ type: "text", text: body }, done("end")]);
}

function done(stop: Stop): ModelEvent {
  return { type: "done", stop, rawStop: stop, refusal: "", output: [], error: undefined };
}

async function* events(items: readonly ModelEvent[]): AsyncIterable<ModelEvent> {
  for (const item of items) yield item;
}

function gate(): { readonly promise: Promise<void>; release: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held = { promise, release };
  gates.push(held);
  return held;
}

async function running(db: DatabaseSync, turnId: string): Promise<void> {
  await until(() => stateOf(db, turnId) === "running", `turn ${turnId} did not start`);
}

async function settled(db: DatabaseSync, turnId: string): Promise<void> {
  await until(
    () => stateOf(db, turnId) !== "running" && stateOf(db, turnId) !== "queued",
    `turn ${turnId} did not finish`,
  );
}

async function until(ready: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (ready()) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  throw new Error(label);
}

function stateOf(db: DatabaseSync, turnId: string): string {
  const row = db.prepare("SELECT status FROM turns WHERE id = ?").get(turnId);
  return row === undefined ? "missing" : text(row, "status");
}
