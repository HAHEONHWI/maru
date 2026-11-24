import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { MethodName, ResponseFrame, Result } from "@chaeyn/maru-protocol";
import { TURN_TOKEN_ENV, tokenForTurn } from "../approvals/token.js";
import { parseBotArgs } from "../cli/bot.js";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { UsageError, DaemonError } from "../daemon/errors.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { int, text, textOrNull } from "../db/rows.js";
import { setToolRunner, unavailableTool } from "../loop/engine.js";
import { searchHistory } from "../tools/history.js";
import { newKey, pairOver, TestClient, type TestKey } from "../protocol/test-client.test-util.js";
import type { ModelEvent, ModelRequest, Provider, ProviderAccount, Stop } from "../providers/index.js";

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];
const extra: DatabaseSync[] = [];
const releases: Array<(events: ModelEvent[]) => void> = [];

afterEach(async () => {
  for (const release of releases.splice(0)) release(reply(""));
  setToolRunner(unavailableTool);
  for (const client of clients.splice(0)) client.close();
  for (const db of extra.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("bot message args", () => {
  it("parses a recipient and the remaining words", () => {
    expect(parseBotArgs(["message", "bot-2", "hello", "there"])).toEqual({
      action: "message",
      bot: "bot-2",
      text: "hello there",
    });
  });

  it("reports usage when the text or the action is missing", () => {
    expect(() => parseBotArgs(["message"])).toThrow(new UsageError("usage: maru bot message <bot> <text>"));
    expect(() => parseBotArgs(["message", "bot-2"])).toThrow(new UsageError("usage: maru bot message <bot> <text>"));
    expect(() => parseBotArgs(["message", "bot-2", "--file", "x"])).toThrow(new UsageError("unknown option --file"));
    expect(() => parseBotArgs(["nope"])).toThrow(new UsageError("usage: maru bot ls | add | templates | set | rm | message | file"));
  });
});

describe("bot messages", () => {
  it("queues a bot turn behind the recipient's running turn", async () => {
    const world = await boot("hold");
    const body = "ping the docks";
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const tokenA = await untilToken(sentA.turn);
    await untilCaptured(world.captured, 1);
    const sentB = ok<"conversation.send">(
      await world.b.call("conversation.send", { conversation: world.conversationB, id: "msg-b", text: "from b" }),
    );
    await untilCaptured(world.captured, 2);
    const sent = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: body, key: "k-queue" },
      undefined,
      tokenEnv(tokenA),
    );
    const page = ok<"conversation.read">(await world.b.call("conversation.read", { conversation: world.conversationB }));
    const event = page.messages.find((message) => message.kind === "event" && message.type === "bot-message");
    expect(event).toMatchObject({ text: `Message from Bot\n${body}` });
    const queued = page.turns.filter((turn) => turn.trigger === "bot");
    expect(queued.map((turn) => turn.state)).toEqual(["queued"]);
    expect(sent.turn).toBe(queued[0]?.id ?? null);
    const releaseB = releases[1];
    if (releaseB === undefined) throw new Error("no hold for bot 2");
    releaseB(reply("done"));
    const turnId = sent.turn;
    if (turnId === null) throw new Error("expected a turn");
    await untilQueued(world.db, turnId, 0);
    await untilCaptured(world.captured, 3);
    const seen = world.captured[2];
    if (seen === undefined) throw new Error("no bot prompt");
    expect(blob(seen)).toContain(body);
    expect(sentB.turn).not.toBe(turnId);
  });

  it("delivers the answer back to the sender", async () => {
    const world = await boot("answer");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const tokenA = await untilToken(sentA.turn);
    const sent = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "ask for the chart", key: "k-reply" },
      undefined,
      tokenEnv(tokenA),
    );
    if (sent.turn === null) throw new Error("expected a turn");
    await untilDone(world.db, sent.turn);
    await untilBotMessages(world.db, world.conversationA, 1);
    const page = ok<"conversation.read">(await world.a.call("conversation.read", { conversation: world.conversationA }));
    const event = page.messages.find((message) => message.kind === "event" && message.type === "bot-message");
    const answer = event?.kind === "event" ? event.text : "";
    expect(answer).toContain("bring the chart");
    expect(answer.startsWith("Message from ")).toBe(true);
    expect(page.turns.filter((turn) => turn.trigger === "bot")).toHaveLength(1);
  });

  it("writes a sixth event and starts no sixth turn", async () => {
    const world = await boot("quiet");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const tokenA = await untilToken(sentA.turn);
    const env = tokenEnv(tokenA);
    const results = [];
    for (let index = 1; index <= 6; index += 1) {
      results.push(
        await callMethod(
          world.daemon.socketPath,
          "bot.message",
          { bot: "bot-2", text: `note ${String(index)}`, key: `k-cap-${String(index)}` },
          undefined,
          env,
        ),
      );
    }
    const sixth = results[5];
    if (sixth === undefined) throw new Error("no sixth result");
    expect(sixth.turn).toBeNull();
    expect(turnIds(world.db, world.conversationB, "bot")).toHaveLength(5);
    for (const id of turnIds(world.db, world.conversationB, "bot")) await untilDone(world.db, id);
    expect(turnIds(world.db, world.conversationB, "bot")).toHaveLength(5);
    expect(botMessageCount(world.db, world.conversationB)).toBe(6);
    expect(botMessageCount(world.db, world.conversationA)).toBe(0);
    const stored = world.db.prepare("SELECT kind, text, turn_id FROM messages WHERE id = ?").get(sixth.message);
    if (stored === undefined) throw new Error("no sixth message");
    expect(text(stored, "kind")).toBe("event");
    expect(text(stored, "text")).toContain("note 6");
    expect(textOrNull(stored, "turn_id")).toBeNull();
  });

  it("refuses a bot posting as another and stores the caller when from is omitted", async () => {
    const world = await boot("hold");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const env = tokenEnv(await untilToken(sentA.turn));
    expect(
      await refusal(() =>
        callMethod(world.daemon.socketPath, "bot.message", { bot: "bot-2", text: "no", key: "k-open" }),
      ),
    ).toEqual({ code: "invalid_params", message: "a message needs a sending bot" });
    expect(
      await refusal(() =>
        callMethod(
          world.daemon.socketPath,
          "bot.message",
          { bot: "bot-2", text: "no", key: "k-cross", from: "bot-2" },
          undefined,
          env,
        ),
      ),
    ).toEqual({ code: "forbidden", message: "a bot cannot post as another" });
    expect(
      await refusal(() =>
        callMethod(world.daemon.socketPath, "bot.message", { bot: "bot-1", text: "no", key: "k-self" }, undefined, env),
      ),
    ).toEqual({ code: "invalid_params", message: "a bot cannot message itself" });
    expect(
      await refusal(() =>
        callMethod(
          world.daemon.socketPath,
          "bot.message",
          { bot: "bot-missing", text: "no", key: "k-miss" },
          undefined,
          env,
        ),
      ),
    ).toEqual({ code: "not_found", message: "no bot bot-missing" });
    expect(
      await refusal(() =>
        callMethod(world.daemon.socketPath, "bot.message", { bot: "bot-2", text: "  ", key: "k-blank" }, undefined, env),
      ),
    ).toEqual({ code: "invalid_params", message: "a message needs text" });
    const sent = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "from me", key: "k-own" },
      undefined,
      env,
    );
    const stored = world.db.prepare("SELECT data FROM messages WHERE id = ?").get(sent.message);
    if (stored === undefined) throw new Error("no message");
    expect(JSON.parse(text(stored, "data"))).toMatchObject({ type: "bot-message", from: "bot-1", key: "k-own" });
  });

  it("returns the same message and turn for the same key", async () => {
    const world = await boot("hold");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const env = tokenEnv(await untilToken(sentA.turn));
    const first = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "once", key: "k-same" },
      undefined,
      env,
    );
    const before = messageCount(world.db, world.conversationB);
    const again = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "once", key: "k-same" },
      undefined,
      env,
    );
    expect(again).toEqual(first);
    expect(messageCount(world.db, world.conversationB)).toBe(before);
    expect(turnIds(world.db, world.conversationB, "bot")).toEqual([first.turn]);
  });

  it("leaves the account alone when the reply has no main conversation", async () => {
    const world = await boot("drop");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const tokenA = await untilToken(sentA.turn);
    world.hideSenderMain.id = world.conversationA;
    const sent = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "ask for the chart", key: "k-drop" },
      undefined,
      tokenEnv(tokenA),
    );
    if (sent.turn === null) throw new Error("expected a turn");
    await untilDone(world.db, sent.turn);
    await pause(50);
    const account = world.db.prepare("SELECT status FROM accounts WHERE id = 'acct-1'").get();
    if (account === undefined) throw new Error("no account");
    expect(text(account, "status")).toBe("unknown");
    expect(botMessageCount(world.db, world.conversationA)).toBe(0);
    expect(turnIds(world.db, world.conversationA, "bot")).toHaveLength(0);
    expect(world.captured.filter((request) => isBotPrompt(request))).toHaveLength(1);
  });

  it("groups three rounds as one exchange and leaves the person's reply outside it", async () => {
    const world = await boot("rounds");
    const sentA = ok<"conversation.send">(
      await world.a.call("conversation.send", { conversation: world.conversationA, id: "msg-a", text: "from a" }),
    );
    const tokenA = await untilToken(sentA.turn);
    const sent = await callMethod(
      world.daemon.socketPath,
      "bot.message",
      { bot: "bot-2", text: "ask for the chart", key: "k-rounds" },
      undefined,
      tokenEnv(tokenA),
    );
    if (sent.turn === null) throw new Error("expected a turn");
    await untilDone(world.db, sent.turn);
    await untilBotMessages(world.db, world.conversationA, 1);
    const releaseA = releases[0];
    if (releaseA === undefined) throw new Error("no hold for the person's turn");
    releaseA(reply("for the person"));
    await untilExchangeSettled(world.db);

    const pageA = ok<"conversation.read">(await world.a.call("conversation.read", { conversation: world.conversationA }));
    const pageB = ok<"conversation.read">(await world.b.call("conversation.read", { conversation: world.conversationB }));
    const marked = [...pageA.messages, ...pageB.messages].flatMap((message) =>
      message.exchange === undefined ? [] : [message.exchange.id],
    );
    expect(new Set(marked).size).toBe(1);
    expect(marked.length).toBeGreaterThan(1);
    const shared = marked[0];
    expect(pageA.messages.some((message) => message.exchange?.id === shared)).toBe(true);
    expect(pageB.messages.some((message) => message.exchange?.id === shared)).toBe(true);
    expect(pageB.messages.find((message) => message.exchange)?.exchange?.bots).toEqual(["bot-1", "bot-2"]);

    const user = pageA.messages.find((message) => message.kind === "user");
    const person = pageA.messages.find((message) => message.kind === "assistant" && message.text === "for the person");
    expect(user?.kind).toBe("user");
    expect(user?.exchange).toBeUndefined();
    if (person === undefined || person.kind !== "assistant") throw new Error("no reply to the person");
    expect(person.exchange).toBeUndefined();

    const texts = (page: Result<"conversation.read">) =>
      page.messages.flatMap((message) => {
        if (message.exchange === undefined) return [];
        if (message.kind !== "event" && message.kind !== "assistant") return [];
        return [message.text];
      });
    expect(texts(pageB).some((text) => text.includes("zephyrlength"))).toBe(true);
    expect(texts(pageB).some((text) => text.includes("second round"))).toBe(true);
    expect(texts(pageB).some((text) => text.includes("third round"))).toBe(true);
    expect(texts(pageA).some((text) => text.includes("zephyrlength"))).toBe(true);
    expect(texts(pageA).join("\n")).not.toContain("for the person");

    expect(unreadOf(world.db, world.conversationA)).toBe(1);
    expect(unreadOf(world.db, world.conversationB)).toBe(0);
    const notices = world.db.prepare("SELECT ref FROM events WHERE type = 'notice'").all().map((row) => text(row, "ref"));
    expect(notices).toEqual([person.id]);
    const found = searchHistory(world.db, world.conversationB, "zephyrlength");
    expect(found.status).toBe("done");
    expect(found.text).toContain("zephyrlength");
  });
});

type Mode = "hold" | "answer" | "quiet" | "drop" | "rounds";

interface World {
  readonly daemon: RunningDaemon;
  readonly db: DatabaseSync;
  readonly a: TestClient;
  readonly b: TestClient;
  readonly conversationA: string;
  readonly conversationB: string;
  readonly captured: ModelRequest[];
  readonly hideSenderMain: { id: string | null };
}

async function boot(mode: Mode): Promise<World> {
  const { home, dataDir } = tempHome();
  const captured: ModelRequest[] = [];
  const hideSenderMain: { id: string | null } = { id: null };
  const dbCell: { db: DatabaseSync | null } = { db: null };
  // One provider for the daemon. A fresh one per turn would reset the scripted reply count.
  const provider = providerFor(mode, captured, hideSenderMain, dbCell);
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    stderr: () => undefined,
    loadProvider: () => Promise.resolve({ provider, account: account() }),
  });
  running.push(daemon);
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  dbCell.db = db;
  extra.push(db);
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  await callMethod(daemon.socketPath, "bot.create", {
    id: "bot-1",
    name: "Bot",
    chain: [{ account: "acct-1", model: "model-a" }],
  });
  await callMethod(daemon.socketPath, "bot.create", {
    id: "bot-2",
    name: "Other",
    chain: [{ account: "acct-1", model: "model-a" }],
  });
  const a = await connect(daemon.port);
  const b = await connect(daemon.port);
  const first = await pair(daemon, home, dataDir, "Box one");
  const second = await pair(daemon, home, dataDir, "Box two");
  expect((await a.hello(first.id, first.key, null)).ok).toBe(true);
  expect((await b.hello(second.id, second.key, null)).ok).toBe(true);
  const listed = await callMethod(daemon.socketPath, "bot.list", {});
  const conversationA = listed.conversations.find((item) => item.bot === "bot-1" && item.kind === "main")?.id;
  const conversationB = listed.conversations.find((item) => item.bot === "bot-2" && item.kind === "main")?.id;
  if (conversationA === undefined || conversationB === undefined) throw new Error("no conversation");
  return { daemon, db, a, b, conversationA, conversationB, captured, hideSenderMain };
}

function tokenEnv(token: string): NodeJS.ProcessEnv {
  return { [TURN_TOKEN_ENV]: token };
}

function turnIds(db: DatabaseSync, conversationId: string, trigger: string): string[] {
  return db
    .prepare("SELECT id FROM turns WHERE conversation_id = ? AND trigger = ? ORDER BY rowid")
    .all(conversationId, trigger)
    .map((row) => text(row, "id"));
}

function messageCount(db: DatabaseSync, conversationId: string): number {
  const row = db.prepare("SELECT count(*) AS n FROM messages WHERE conversation_id = ?").get(conversationId);
  if (row === undefined) return 0;
  return int(row, "n");
}

function botMessageCount(db: DatabaseSync, conversationId: string): number {
  const rows = db.prepare("SELECT data FROM messages WHERE conversation_id = ? AND kind = 'event'").all(conversationId);
  let count = 0;
  for (const row of rows) {
    const data = JSON.parse(text(row, "data")) as { type?: string };
    if (data.type === "bot-message") count += 1;
  }
  return count;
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

async function untilDone(db: DatabaseSync, id: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const row = db.prepare("SELECT status, error FROM turns WHERE id = ?").get(id);
    if (row !== undefined && text(row, "status") === "done") return;
    await pause(5);
  }
  const row = db.prepare("SELECT status, error FROM turns WHERE id = ?").get(id);
  const status = row === undefined ? "missing" : text(row, "status");
  const error = row === undefined ? null : textOrNull(row, "error");
  throw new Error(`turn ${id} is ${status}${error === null ? "" : `: ${error}`}`);
}

async function untilQueued(db: DatabaseSync, id: string, queued: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const row = db.prepare("SELECT status, queued, error FROM turns WHERE id = ?").get(id);
    if (row !== undefined && text(row, "status") === "running" && int(row, "queued") === queued) return;
    await pause(5);
  }
  const row = db.prepare("SELECT status, queued, error FROM turns WHERE id = ?").get(id);
  throw new Error(`turn ${id} stayed ${row === undefined ? "missing" : JSON.stringify(row)}`);
}

function unreadOf(db: DatabaseSync, conversationId: string): number {
  const row = db.prepare("SELECT unread_count FROM conversations WHERE id = ?").get(conversationId);
  if (row === undefined) throw new Error(`no conversation ${conversationId}`);
  return int(row, "unread_count");
}

async function untilExchangeSettled(db: DatabaseSync): Promise<void> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const busy = db.prepare("SELECT count(*) AS n FROM turns WHERE status = 'running' OR queued = 1").get();
    const texts = db
      .prepare("SELECT text FROM messages WHERE kind = 'assistant'")
      .all()
      .map((row) => text(row, "text"));
    const done =
      busy !== undefined &&
      int(busy, "n") === 0 &&
      texts.includes("zephyrlength") &&
      texts.includes("second round") &&
      texts.includes("third round") &&
      texts.includes("for the person");
    if (done) return;
    await pause(10);
  }
  const turns = db.prepare("SELECT id, trigger, status, queued, error FROM turns").all();
  const stored = db
    .prepare("SELECT kind, text FROM messages WHERE kind = 'assistant' OR kind = 'event'")
    .all()
    .map((row) => `${text(row, "kind")}:${text(row, "text")}`);
  throw new Error(`exchange did not settle: ${JSON.stringify(turns)} texts ${JSON.stringify(stored)}`);
}

async function untilBotMessages(db: DatabaseSync, conversationId: string, count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (botMessageCount(db, conversationId) >= count) return;
    await pause(5);
  }
  throw new Error(`bot messages ${String(botMessageCount(db, conversationId))}, wanted ${String(count)}`);
}

async function untilToken(turnId: string): Promise<string> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const token = tokenForTurn(turnId);
    if (token !== null) return token;
    await pause(5);
  }
  throw new Error("no turn token");
}

async function untilCaptured(captured: ModelRequest[], count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (captured.length >= count) return;
    await pause(5);
  }
  throw new Error(`captured ${String(captured.length)}, wanted ${String(count)}`);
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function ok<M extends MethodName>(frame: ResponseFrame): Result<M> {
  if (!frame.ok) throw new Error(`${frame.error.code} ${frame.error.message}`);
  return frame.result as Result<M>;
}

async function refusal(runCall: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await runCall();
  } catch (error) {
    if (error instanceof DaemonError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error("expected a refusal");
}

function blob(request: ModelRequest): string {
  return request.messages.map((message) => message.text).join("\n");
}

function providerFor(
  mode: Mode,
  captured: ModelRequest[],
  hideSenderMain: { id: string | null },
  dbCell: { db: DatabaseSync | null },
): Provider {
  if (mode === "hold") return holding(captured);
  let seen = 0;
  return {
    wire: "messages",
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream(request) {
      captured.push(request);
      if (!isBotPrompt(request)) {
        const pending = new Promise<ModelEvent[]>((resolve) => {
          releases.push(resolve);
        });
        return events(pending);
      }
      seen += 1;
      if (mode === "drop" && hideSenderMain.id !== null) {
        dbCell.db?.prepare("UPDATE conversations SET kind = 'briefing' WHERE id = ?").run(hideSenderMain.id);
      }
      if (mode === "rounds") {
        const script = ["zephyrlength", "second round", "third round"];
        return events(reply(script[seen - 1] ?? ""));
      }
      return events(reply(mode === "quiet" || seen > 1 ? "" : "bring the chart"));
    },
    classify: () => ({ failure: "invalid_request", action: "stop", retryAfterSeconds: null, message: "failed" }),
  };
}

function isBotPrompt(request: ModelRequest): boolean {
  return request.messages.some((message) => message.role === "user" && message.text.startsWith("Message from "));
}

function holding(captured: ModelRequest[]): Provider {
  return {
    wire: "messages",
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream(request) {
      captured.push(request);
      const pending = new Promise<ModelEvent[]>((resolve) => {
        releases.push(resolve);
      });
      return events(pending);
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

function reply(body: string): ModelEvent[] {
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
