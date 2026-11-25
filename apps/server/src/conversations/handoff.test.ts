import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { MethodName, ResponseFrame, Result } from "@chaeyn/maru-protocol";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { int, text, textOrNull } from "../db/rows.js";
import { newKey, pairOver, TestClient, type TestKey } from "../protocol/test-client.test-util.js";
import type { ModelEvent, ModelRequest, Provider, ProviderAccount, Stop } from "../providers/index.js";

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];
const extra: DatabaseSync[] = [];
const releases: Array<(events: ModelEvent[]) => void> = [];

afterEach(async () => {
  for (let guard = 0; guard < 20 && releases.length > 0; guard += 1) {
    for (const release of releases.splice(0)) release(modelReply("ok"));
    await pause(10);
  }
  for (const client of clients.splice(0)) client.close();
  for (const db of extra.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("direct mention handoff", () => {
  it("hands a direct mention to the named bot and copies the reply back", async () => {
    const captured: ModelRequest[] = [];
    const world = await boot(captured, "answer");
    const chats = await mains(world.a);
    const lead = chatId(chats, "lead");
    const scout = chatId(chats, "scout");

    const earlier = ok<"conversation.send">(
      await world.a.call("conversation.send", {
        conversation: lead,
        id: "msg-earlier",
        text: "Decision: ship Friday",
      }),
    );
    await untilDone(world.db, earlier.turn);

    const sent = ok<"conversation.send">(
      await world.a.call("conversation.send", {
        conversation: lead,
        id: "msg-hand",
        text: "@scout check https://example.com/a",
      }),
    );
    await untilDone(world.db, sent.turn);
    const botTurn = turnIdForKey(world.db, "handoff:msg-hand:scout");
    await untilDone(world.db, botTurn);

    const scoutPage = await read(world.a, scout);
    const inbound = scoutPage.messages.find((message) => message.kind === "event" && message.type === "bot-message");
    if (inbound === undefined || inbound.kind !== "event") throw new Error("no bot message");
    expect(inbound.text.startsWith("Message from Lead\n")).toBe(true);
    expect(inbound.text).toContain("For the user");
    expect(inbound.text).toContain("What to do:");
    expect(inbound.text).toContain("https://example.com/a");
    expect(inbound.text).toContain("Decision: ship Friday");
    expect(inbound.forUser).toBe(true);
    expect(inbound.exchange?.id).toBeTruthy();
    const stored = storedData(world.db, inbound.id);
    expect(stored["forUser"]).toBe(true);
    expect(record(stored["handoff"])["source"]).toBe(lead);

    const leadPage = await read(world.a, lead);
    const user = leadPage.messages.find((message) => message.kind === "user" && message.id === "msg-hand");
    expect(user?.kind === "user" ? user.text : "").toBe("@scout check https://example.com/a");
    const handed = leadPage.messages.find((message) => message.kind === "event" && message.type === "handoff");
    if (handed === undefined || handed.kind !== "event") throw new Error("no handoff row");
    expect(handed.text).toBe("Handed to Scout");
    expect(handed.handoff).toMatchObject({ bot: "scout", name: "Scout", conversation: scout });
    expect(handed.handoff?.brief).toContain("https://example.com/a");
    expect(handed.exchange).toBeUndefined();
    const card = leadPage.messages.find((message) => message.kind === "card" && message.link !== undefined);
    if (card === undefined || card.kind !== "card") throw new Error("no reply card");
    expect(card.text).toBe("shipped the draft");
    expect(card.routine).toBeNull();
    expect(card.turn).toBeNull();
    expect(card.link).toEqual({ bot: "scout", name: "Scout", conversation: scout });
    expect(card.exchange).toBeUndefined();
    expect(record(storedData(world.db, inbound.id)["handoff"])["reply"]).toBe(card.id);

    const cue = captured.find((request) => blob(request).includes("Mentioned: Scout (scout)"));
    expect(cue).toBeDefined();
    expect(blob(cue)).toContain("A brief was already sent");
    const leadReply = leadPage.messages.find((message) => message.kind === "assistant" && message.turn === sent.turn);
    expect(leadReply?.kind === "assistant" ? leadReply.text : "").toBe("ok");

    const again = ok<"conversation.send">(
      await world.a.call("conversation.send", {
        conversation: lead,
        id: "msg-hand",
        text: "@scout check https://example.com/a",
      }),
    );
    expect(again.turn).toBe(sent.turn);
    expect(countKey(world.db, "handoff:msg-hand:scout")).toBe(1);
  });

  it("leaves a mention of the current bot as plain text", async () => {
    const world = await boot([], "answer");
    const lead = chatId(await mains(world.a), "lead");
    const sent = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: lead, id: "msg-self", text: "@lead hello" }),
    );
    await untilDone(world.db, sent.turn);
    expect(countType(world.db, "handoff")).toBe(0);
    expect(countType(world.db, "bot-message")).toBe(0);
    const page = await read(world.a, lead);
    const user = page.messages.find((message) => message.id === "msg-self");
    expect(user?.kind === "user" ? user.text : "").toBe("@lead hello");
  });

  it("sends one brief to each mentioned bot", async () => {
    const world = await boot([], "answer");
    const chats = await mains(world.a);
    const lead = chatId(chats, "lead");
    const sent = ok<"conversation.send">(
      await world.a.call("conversation.send", {
        conversation: lead,
        id: "msg-two",
        text: "@scout and @ada check the dock",
      }),
    );
    await untilDone(world.db, sent.turn);
    await untilDone(world.db, turnIdForKey(world.db, "handoff:msg-two:scout"));
    await untilDone(world.db, turnIdForKey(world.db, "handoff:msg-two:ada"));
    expect(countKey(world.db, "handoff:msg-two:scout")).toBe(1);
    expect(countKey(world.db, "handoff:msg-two:ada")).toBe(1);
    const page = await read(world.a, lead);
    const labels = page.messages.flatMap((message) =>
      message.kind === "event" && message.type === "handoff" ? [message.text] : [],
    );
    expect(labels).toEqual(["Handed to Scout", "Handed to Ada"]);
  });

  it("does not hand off a team post", async () => {
    const world = await boot([], "answer");
    const chats = await mains(world.a);
    const created = ok<"team.create">(
      await world.a.call("team.create", {
        id: "team-1",
        title: "Launch",
        coordinator: "lead",
        members: ["lead", "scout", "ada"],
      }),
    );
    expect(created.kind).toBe("team");
    const sent = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: "team-1", id: "msg-team", text: "@scout hello" }),
    );
    await untilDone(world.db, sent.turn);
    expect(countType(world.db, "handoff")).toBe(0);
    const scoutPage = await read(world.a, chatId(chats, "scout"));
    expect(scoutPage.messages.some((message) => message.kind === "user" && message.text === "@scout hello")).toBe(true);
  });

  it("does not mention the sender back while the handoff has no reply", async () => {
    const world = await boot([], "hold");
    const chats = await mains(world.a);
    const lead = chatId(chats, "lead");
    const scout = chatId(chats, "scout");
    const sent = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: lead, id: "msg-loop", text: "@scout check the dock" }),
    );
    await untilCaptured(world.captured, 2);
    const inboundId = messageIdForKey(world.db, "handoff:msg-loop:scout");
    expect(record(storedData(world.db, inboundId)["handoff"])["reply"]).toBeNull();

    const reverse = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: scout, id: "msg-back", text: "@lead something" }),
    );
    expect(countKey(world.db, "handoff:msg-back:lead")).toBe(0);
    expect(countType(world.db, "handoff")).toBe(1);

    const botTurn = turnIdForKey(world.db, "handoff:msg-loop:scout");
    await releaseUntilQuiet(world.db, [sent.turn, botTurn, reverse.turn]);
    const leadPage = await read(world.a, lead);
    const card = leadPage.messages.find((message) => message.kind === "card");
    if (card === undefined) throw new Error("no reply card");
    expect(record(storedData(world.db, inboundId)["handoff"])["reply"]).toBe(card.id);
    expect(countKey(world.db, "handoff:msg-back:lead")).toBe(0);
    const leadInbound = (await read(world.a, lead)).messages.filter(
      (message) => message.kind === "event" && message.type === "bot-message",
    );
    expect(leadInbound).toEqual([]);
  });
});

interface World {
  readonly daemon: RunningDaemon;
  readonly db: DatabaseSync;
  readonly a: TestClient;
  readonly captured: ModelRequest[];
}

async function boot(captured: ModelRequest[], mode: "answer" | "hold"): Promise<World> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    stderr: () => undefined,
    loadProvider: () => Promise.resolve({ provider: provider(captured, mode), account: account() }),
  });
  running.push(daemon);
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  extra.push(db);
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  for (const bot of [
    { id: "lead", name: "Lead" },
    { id: "scout", name: "Scout" },
    { id: "ada", name: "Ada" },
  ]) {
    await callMethod(daemon.socketPath, "bot.create", {
      id: bot.id,
      name: bot.name,
      chain: [{ account: "acct-1", model: "model-a" }],
    });
  }
  const a = await connect(daemon.port);
  const first = await pair(daemon, home, dataDir, "Box one");
  expect((await a.hello(first.id, first.key, null)).ok).toBe(true);
  return { daemon, db, a, captured };
}

async function pair(
  daemon: RunningDaemon,
  home: string,
  dataDir: string,
  name: string,
): Promise<{ id: string; key: TestKey }> {
  const listed = await run(["device", "pair", name], { env: { MARU_HOME: dataDir }, home });
  expect(listed.exitCode).toBe(0);
  const code = /^code: (\S+)$/m.exec(listed.stdout)?.[1];
  if (code === undefined) throw new Error(`no code in ${listed.stdout}`);
  const key = newKey();
  const response = await pairOver(daemon.port, code, key);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { device: string };
  return { id: body.device, key };
}

async function connect(port: number): Promise<TestClient> {
  const client = await TestClient.connect(port);
  clients.push(client);
  return client;
}

async function mains(client: TestClient): Promise<Map<string, string>> {
  const list = ok<"bot.list">(await client.call("bot.list", {}));
  const map = new Map<string, string>();
  for (const conversation of list.conversations) {
    if (conversation.kind === "main") map.set(conversation.bot, conversation.id);
  }
  return map;
}

function chatId(chats: ReadonlyMap<string, string>, botId: string): string {
  const id = chats.get(botId);
  if (id === undefined) throw new Error(`no main for ${botId}`);
  return id;
}

async function read(client: TestClient, conversationId: string): Promise<Result<"conversation.read">> {
  return ok<"conversation.read">(await client.call("conversation.read", { conversation: conversationId }));
}

function ok<M extends MethodName>(frame: ResponseFrame): Result<M> {
  if (!frame.ok) throw new Error(`${frame.error.code} ${frame.error.message}`);
  return frame.result as Result<M>;
}

async function untilDone(db: DatabaseSync, id: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (isDone(db, id)) return;
    await pause(5);
  }
  const row = db.prepare("SELECT status, error FROM turns WHERE id = ?").get(id);
  const status = row === undefined ? "missing" : text(row, "status");
  const error = row === undefined ? null : textOrNull(row, "error");
  throw new Error(`turn ${id} is ${status}${error === null ? "" : `: ${error}`}`);
}

function isDone(db: DatabaseSync, id: string): boolean {
  const row = db.prepare("SELECT status FROM turns WHERE id = ?").get(id);
  return row !== undefined && text(row, "status") === "done";
}

async function untilCaptured(captured: readonly ModelRequest[], count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (captured.length >= count) return;
    await pause(5);
  }
  throw new Error(`saw ${String(captured.length)} requests, wanted ${String(count)}`);
}

async function releaseUntilQuiet(db: DatabaseSync, ids: readonly string[]): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    for (const release of releases.splice(0)) release(modelReply("ok"));
    const runningTurn = db.prepare("SELECT count(*) AS n FROM turns WHERE status = 'running'").get();
    const quiet = ids.every((id) => isDone(db, id)) && runningTurn !== undefined && int(runningTurn, "n") === 0;
    if (quiet && releases.length === 0) return;
    await pause(10);
  }
  throw new Error("held turns did not finish");
}

function turnIdForKey(db: DatabaseSync, key: string): string {
  const row = db
    .prepare(
      `SELECT turn_id FROM messages
       WHERE kind = 'event' AND json_extract(data, '$.key') = ?`,
    )
    .get(key);
  const id = row === undefined ? null : textOrNull(row, "turn_id");
  if (id === null) throw new Error(`no turn for ${key}`);
  return id;
}

function messageIdForKey(db: DatabaseSync, key: string): string {
  const row = db
    .prepare(`SELECT id FROM messages WHERE kind = 'event' AND json_extract(data, '$.key') = ?`)
    .get(key);
  if (row === undefined) throw new Error(`no message for ${key}`);
  return text(row, "id");
}

function countKey(db: DatabaseSync, key: string): number {
  const row = db.prepare("SELECT count(*) AS n FROM messages WHERE json_extract(data, '$.key') = ?").get(key);
  if (row === undefined) return 0;
  return int(row, "n");
}

function countType(db: DatabaseSync, type: string): number {
  const row = db.prepare("SELECT count(*) AS n FROM messages WHERE json_extract(data, '$.type') = ?").get(type);
  if (row === undefined) return 0;
  return int(row, "n");
}

function storedData(db: DatabaseSync, id: string): Record<string, unknown> {
  const row = db.prepare("SELECT data FROM messages WHERE id = ?").get(id);
  if (row === undefined) throw new Error(`no message ${id}`);
  const parsed: unknown = JSON.parse(text(row, "data"));
  return record(parsed);
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected an object");
  return value as Record<string, unknown>;
}

function blob(request: ModelRequest | undefined): string {
  if (request === undefined) return "";
  return request.messages.map((message) => ("text" in message ? message.text : "")).join("\n");
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function provider(captured: ModelRequest[], mode: "answer" | "hold"): Provider {
  return {
    wire: "messages",
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream(request) {
      captured.push(request);
      if (mode === "hold") {
        const pending = new Promise<ModelEvent[]>((resolve) => {
          releases.push(resolve);
        });
        return events(pending);
      }
      const body = blob(request).includes("What to do:") ? "shipped the draft" : "ok";
      return events(modelReply(body));
    },
    classify: () => ({ failure: "invalid_request", action: "stop", retryAfterSeconds: null, message: "failed" }),
  };
}

function account(): ProviderAccount {
  return {
    id: "acct-1",
    provider: "anthropic",
    wire: "messages",
    baseUrl: "https://example.test/v1",
    apiKey: "test-not-a-key",
  };
}

function modelReply(body: string): ModelEvent[] {
  return [{ type: "text", text: body }, done("end")];
}

function done(stop: Stop): ModelEvent {
  return { type: "done", stop, rawStop: stop, refusal: "", output: [], error: undefined };
}

function events(list: ModelEvent[] | Promise<ModelEvent[]>): AsyncIterable<ModelEvent> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const value of await list) yield value;
    },
  };
}
