import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { Message, MethodName, ResponseFrame, Result, TeamRoute } from "@chaeyn/maru-protocol";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { int, text } from "../db/rows.js";
import { newKey, pairOver, TestClient, type TestKey } from "../protocol/test-client.test-util.js";
import type { ModelEvent, Provider, ProviderAccount, Stop } from "../providers/index.js";
import { finish, setTeamRouters, TYPESAFE_SECRET, type JevAnswer, type JevClient, type TeamRouteInput } from "./team-route.js";

interface Pick {
  readonly answer: string | null;
  readonly sure?: boolean;
  readonly work?: readonly string[];
  readonly read?: readonly string[];
}

interface Script {
  routes: Record<string, Pick | "fail">;
  reader: string;
  worker: string;
}

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];
const extra: DatabaseSync[] = [];

afterEach(async () => {
  setTeamRouters({ jev: null, leader: null });
  for (const client of clients.splice(0)) client.close();
  for (const db of extra.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

const CONTEXT_ROUTES: Record<string, Pick> = {
  "@ada can you check the plan?": { answer: "ada" },
  "and the budget?": { answer: "ada", read: ["lead"] },
  "@scout please draft the notes": { answer: "scout", read: ["ada"] },
  "why that number?": { answer: "ada" },
};

describe("team routing", () => {
  for (const backend of ["jev", "leader"] as const) {
    it(`routes by thread context with ${backend === "jev" ? "a faked Jev client" : "the leader's team_route result"}`, async () => {
      const script: Script = { routes: { ...CONTEXT_ROUTES }, reader: "", worker: "ok" };
      const world = await boot(script);
      const seen: TeamRouteInput[] = [];
      if (backend === "jev") {
        await storeKey(world);
        setTeamRouters({ jev: () => fakeJev(script, seen) });
      }
      const teamId = await launchTeam(world);

      await post(world, teamId, "p1", "@ada can you check the plan?");
      expect(routeOf(await teamPost(world, teamId, "p1"))).toEqual({ backend, roles: [{ bot: "ada", role: "answer" }], done: ["ada"] });

      await post(world, teamId, "p2", "and the budget?");
      const followUp = await teamPost(world, teamId, "p2");
      expect(routeOf(followUp)).toEqual({
        backend,
        roles: [
          { bot: "ada", role: "answer" },
          { bot: "lead", role: "read" },
        ],
        done: expect.arrayContaining(["ada", "lead"]) as unknown,
      });
      expect(turnsIn(world.db, teamId)).toBe(0);
      const leadSeat = await seatId(world.a, teamId, "lead");
      const leadRows = (await read(world.a, leadSeat)).messages;
      expect(leadRows.find((row) => row.kind === "user")?.team).toEqual({ conversation: teamId, post: "p2", role: "read" });
      expect(leadRows.some((row) => row.kind === "assistant")).toBe(false);
      if (backend === "jev") {
        const state = JSON.stringify(seen.at(-1));
        expect(state).toContain("@ada can you check the plan?");
        expect(state).toContain("answer from Ada");
      } else {
        const prompt = world.routerPrompts.at(-1) ?? "";
        expect(prompt).toContain("person: @ada can you check the plan?");
        expect(prompt).toContain("Ada: answer from Ada");
        expect(prompt).toContain("Named in the post: nobody");
      }

      await post(world, teamId, "p3", "@scout please draft the notes");
      expect(routeOf(await teamPost(world, teamId, "p3")).roles).toEqual([
        { bot: "scout", role: "answer" },
        { bot: "ada", role: "read" },
      ]);

      const adaSeat = await seatId(world.a, teamId, "ada");
      const adaAnswer = (await read(world.a, adaSeat)).messages.find((row) => row.kind === "assistant");
      if (adaAnswer === undefined) throw new Error("no answer from ada");
      await post(world, teamId, "p4", "why that number?", adaAnswer.id);
      expect(routeOf(await teamPost(world, teamId, "p4")).roles).toEqual([{ bot: "ada", role: "answer" }]);
      expect(turnsIn(world.db, teamId)).toBe(0);
      if (backend === "leader") expect(world.routerPrompts.at(-1)).toContain("Replying to a message by: Ada");
    });
  }

  it("falls back to today's rules when Jev and the leader both fail", async () => {
    const script: Script = { routes: { "and the budget?": "fail", "@scout hi": "fail" }, reader: "", worker: "ok" };
    const world = await boot(script);
    await storeKey(world);
    setTeamRouters({
      jev: () => ({
        ask: () => Promise.reject(new Error("TypeSafe is down")),
      }),
    });
    const teamId = await launchTeam(world);
    await post(world, teamId, "p1", "and the budget?");
    expect(routeOf(await teamPost(world, teamId, "p1"))).toEqual({ backend: "rules", roles: [{ bot: "lead", role: "answer" }], done: ["lead"] });
    expect(turnsIn(world.db, teamId)).toBe(1);
    await post(world, teamId, "p2", "@scout hi");
    expect(routeOf(await teamPost(world, teamId, "p2")).roles).toEqual([{ bot: "scout", role: "answer" }]);
    expect(turnsIn(world.db, teamId)).toBe(1);
  });

  it("asks the leader when Jev is unsure", async () => {
    const script: Script = { routes: { "and the budget?": { answer: "scout" } }, reader: "", worker: "ok" };
    const world = await boot(script);
    await storeKey(world);
    setTeamRouters({ jev: () => fakeJev({ ...script, routes: { "and the budget?": { answer: "ada", sure: false } } }, []) });
    const teamId = await launchTeam(world);
    await post(world, teamId, "p1", "and the budget?");
    expect(routeOf(await teamPost(world, teamId, "p1"))).toMatchObject({ backend: "leader", roles: [{ bot: "scout", role: "answer" }] });
  });

  it("keeps a reader silent unless it flags a blocker, and a worker silent when it only acknowledges", async () => {
    const script: Script = {
      routes: { "ship it": { answer: "ada", read: ["lead"], work: ["scout"] } },
      reader: "Noted, nothing to add.",
      worker: "OK",
    };
    const world = await boot(script);
    const teamId = await launchTeam(world);
    await post(world, teamId, "p1", "ship it");
    const leadSeat = await seatId(world.a, teamId, "lead");
    const scoutSeat = await seatId(world.a, teamId, "scout");
    expect((await read(world.a, leadSeat)).messages.map((row) => row.kind)).toEqual(["user"]);
    expect((await read(world.a, scoutSeat)).messages.map((row) => row.kind)).toEqual(["user"]);
    expect(world.systems.some((system) => system.includes("shared with you for context only"))).toBe(true);
    expect(world.systems.some((system) => system.includes("start or continue a task"))).toBe(true);
    expect(routeOf(await teamPost(world, teamId, "p1")).done).toEqual(expect.arrayContaining(["ada", "lead", "scout"]));

    script.routes["ship it again"] = { answer: "ada", read: ["lead"], work: ["scout"] };
    script.reader = "[blocker] the budget is frozen until Monday";
    script.worker = "Drafted the release notes in notes.md.";
    await post(world, teamId, "p2", "ship it again");
    expect(assistantTexts(await read(world.a, leadSeat))).toEqual(["[blocker] the budget is frozen until Monday"]);
    expect(assistantTexts(await read(world.a, scoutSeat))).toEqual(["Drafted the release notes in notes.md."]);
  });

  it("lets another member answer instead and records the correction", async () => {
    const script: Script = { routes: { "and the budget?": { answer: "ada", read: ["lead"] } }, reader: "", worker: "ok" };
    const world = await boot(script);
    const teamId = await launchTeam(world);
    await post(world, teamId, "p1", "and the budget?");
    const route = ok<"team.reroute">(await world.a.call("team.reroute", { post: "p1", bot: "scout", key: "k-1" }));
    expect(route.roles).toEqual([
      { bot: "scout", role: "answer" },
      { bot: "ada", role: "read" },
      { bot: "lead", role: "read" },
    ]);
    expect(route.corrections?.map((item) => item.bot)).toEqual(["scout"]);
    await untilIdle(world.db);
    const scoutSeat = await seatId(world.a, teamId, "scout");
    const scoutRows = (await read(world.a, scoutSeat)).messages;
    expect(scoutRows.find((row) => row.kind === "user")).toMatchObject({ text: "and the budget?", team: { conversation: teamId, post: "p1" } });
    expect(assistantTexts(await read(world.a, scoutSeat))).toEqual(["answer from Scout"]);
    expect(routeOf(await teamPost(world, teamId, "p1")).done).toContain("scout");

    const again = ok<"team.reroute">(await world.a.call("team.reroute", { post: "p1", bot: "scout", key: "k-2" }));
    expect(again.corrections).toHaveLength(1);
    expect(codeOf(await world.a.call("team.reroute", { post: "p1", bot: "nobody", key: "k-3" }))).toBe("invalid_params");

    const cli = await run(["team", "reroute", "p1", "lead"], { env: { MARU_HOME: world.dataDir }, home: world.home });
    expect(cli.stdout).toBe("lead  answer\nscout  read\nada  read\n");
  });
});

describe("team route rules", () => {
  const input: TeamRouteInput = {
    post: "hi",
    leader: "lead",
    members: ["lead", "ada", "scout", "mia", "noa"].map((id) => ({ id, name: id, scope: id })),
    named: [],
    quotedAuthor: null,
    recent: [],
  };

  it("gives a named member at least answer, one role each, and caps readers and workers", () => {
    expect(finish({ answer: "ada", work: ["ada", "scout"], read: ["scout", "lead", "mia", "noa"] }, { ...input, named: ["noa"] })).toEqual([
      { bot: "ada", role: "answer" },
      { bot: "noa", role: "answer" },
      { bot: "scout", role: "work" },
      { bot: "lead", role: "read" },
      { bot: "mia", role: "read" },
    ]);
    expect(finish({ answer: null, work: [], read: ["lead", "ada", "scout", "mia"] }, input)).toEqual([
      { bot: "lead", role: "read" },
      { bot: "ada", role: "read" },
      { bot: "scout", role: "read" },
    ]);
  });

  it("treats a decision with nobody or only unknown ids as a failure", () => {
    expect(finish({ answer: null, work: [], read: [] }, input)).toBeNull();
    expect(finish({ answer: "ghost", work: ["ghost"], read: [] }, input)).toBeNull();
  });
});

interface World {
  readonly daemon: RunningDaemon;
  readonly home: string;
  readonly dataDir: string;
  readonly db: DatabaseSync;
  readonly a: TestClient;
  readonly routerPrompts: string[];
  readonly systems: string[];
}

const NAMES: Record<string, string> = { lead: "Lead", ada: "Ada", scout: "Scout" };

function fakeJev(script: Script, seen: TeamRouteInput[] | object[]): JevClient {
  return {
    ask(state, questions) {
      (seen as object[]).push(state);
      expect(Object.keys(questions).sort()).toEqual(["answerer", "read_0", "read_1", "read_2", "work_0", "work_1", "work_2"]);
      const members = state["members"] as { key: string; name: string }[];
      const pick = script.routes[state["post"] as string];
      if (pick === undefined || pick === "fail") return Promise.reject(new Error("no route"));
      const key = (bot: string | null): string => (bot === null ? "none" : (members.find((member) => member.name === NAMES[bot])?.key ?? "none"));
      const answers: Record<string, JevAnswer> = {
        answerer: { choice: key(pick.answer), probabilities: { [key(pick.answer)]: pick.sure === false ? 0.4 : 0.9 } },
      };
      members.forEach((member, index) => {
        const bot = Object.keys(NAMES).find((id) => NAMES[id] === member.name) ?? "";
        answers[`read_${String(index)}`] = { noul: pick.read?.includes(bot) === true ? 0.8 : 0.1 };
        answers[`work_${String(index)}`] = { noul: pick.work?.includes(bot) === true ? 0.8 : 0.1 };
      });
      return Promise.resolve(answers);
    },
  };
}

async function boot(script: Script): Promise<World> {
  const { home, dataDir } = tempHome();
  const routerPrompts: string[] = [];
  const systems: string[] = [];
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    env: {},
    platform: "linux",
    stderr: () => undefined,
    loadProvider: () => Promise.resolve({ provider: provider(script, routerPrompts, systems), account: account() }),
  });
  running.push(daemon);
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  extra.push(db);
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  for (const [id, name] of Object.entries(NAMES)) {
    await callMethod(daemon.socketPath, "bot.create", { id, name, chain: [{ account: "acct-1", model: "model-a" }] });
  }
  const a = await TestClient.connect(daemon.port);
  clients.push(a);
  const paired = await pair(daemon, home, dataDir);
  expect((await a.hello(paired.id, paired.key, null)).ok).toBe(true);
  return { daemon, home, dataDir, db, a, routerPrompts, systems };
}

function provider(script: Script, routerPrompts: string[], systems: string[]): Provider {
  return {
    wire: "messages",
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream(request) {
      const system = request.system ?? "";
      if (request.tools?.some((tool) => tool.name === "team_route") === true) {
        const prompt = request.messages[0]?.role === "user" ? request.messages[0].text : "";
        routerPrompts.push(prompt);
        const latest = prompt.slice(prompt.lastIndexOf("Latest post:\n") + "Latest post:\n".length);
        const pick = script.routes[latest];
        if (pick === undefined || pick === "fail") return events(reply("no route"));
        const args = JSON.stringify({ answer: pick.answer, work: pick.work ?? [], read: pick.read ?? [] });
        return events([{ type: "tool_call", call: { id: "call-1", name: "team_route", arguments: args } }, done("tool_use")]);
      }
      systems.push(system);
      if (system.includes("shared with you for context only")) return events(reply(script.reader));
      if (system.includes("start or continue a task")) return events(reply(script.worker));
      const named = Object.values(NAMES).find((name) => system.includes(`# ${name}`));
      return events(reply(`answer from ${named ?? "someone"}`));
    },
    classify: () => ({ failure: "invalid_request", action: "stop", retryAfterSeconds: null, message: "failed" }),
  };
}

async function storeKey(world: World): Promise<void> {
  const unlocked = await run(["unlock"], { env: { MARU_HOME: world.dataDir }, home: world.home, stdinText: "test-passphrase-7d1c", platform: "linux" });
  expect(unlocked.exitCode).toBe(0);
  await world.daemon.secrets.put(TYPESAFE_SECRET, "test-not-a-key");
}

async function launchTeam(world: World): Promise<string> {
  return ok<"team.create">(
    await world.a.call("team.create", { id: "team-1", title: "Launch", coordinator: "lead", members: ["lead", "ada", "scout"] }),
  ).id;
}

async function post(world: World, teamId: string, id: string, body: string, replyTo?: string): Promise<void> {
  ok<"conversation.send">(
    await world.a.call("conversation.send", { conversation: teamId, id, text: body, ...(replyTo === undefined ? {} : { replyTo }) }),
  );
  await untilIdle(world.db);
}

async function teamPost(world: World, teamId: string, id: string): Promise<Message> {
  const row = (await read(world.a, teamId)).messages.find((message) => message.id === id);
  if (row === undefined) throw new Error(`no post ${id}`);
  return row;
}

function routeOf(message: Message): TeamRoute {
  if (message.kind !== "user" || message.teamRoute === undefined) throw new Error(`post ${message.id} has no route`);
  return message.teamRoute;
}

function assistantTexts(page: Result<"conversation.read">): string[] {
  return page.messages.flatMap((message) => (message.kind === "assistant" ? [message.text] : []));
}

function turnsIn(db: DatabaseSync, conversationId: string): number {
  const row = db.prepare("SELECT count(*) AS n FROM turns WHERE conversation_id = ?").get(conversationId);
  return row === undefined ? 0 : int(row, "n");
}

async function seatId(client: TestClient, teamId: string, botId: string): Promise<string> {
  const list = ok<"bot.list">(await client.call("bot.list", {}));
  const seat = list.conversations.find((item) => item.id === teamId)?.seats?.find((item) => item.bot === botId);
  if (seat === undefined) throw new Error(`no seat for ${botId}`);
  return seat.conversation;
}

async function read(client: TestClient, conversationId: string): Promise<Result<"conversation.read">> {
  return ok<"conversation.read">(await client.call("conversation.read", { conversation: conversationId }));
}

async function untilIdle(db: DatabaseSync): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const row = db.prepare("SELECT count(*) AS n FROM turns WHERE status = 'running'").get();
    if (row !== undefined && int(row, "n") === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const stuck = db.prepare("SELECT id, conversation_id FROM turns WHERE status = 'running'").all();
  throw new Error(`turns still running: ${stuck.map((row) => text(row, "id")).join(", ")}`);
}

async function pair(daemon: RunningDaemon, home: string, dataDir: string): Promise<{ id: string; key: TestKey }> {
  const listed = await run(["device", "pair", "Box one"], { env: { MARU_HOME: dataDir }, home });
  const code = /^code: (\S+)$/m.exec(listed.stdout)?.[1];
  if (code === undefined) throw new Error(`no code in ${listed.stdout}`);
  const key = newKey();
  const response = await pairOver(daemon.port, code, key);
  const body = (await response.json()) as { device: string };
  return { id: body.device, key };
}

function account(): ProviderAccount {
  return { id: "acct-1", provider: "anthropic", wire: "messages", baseUrl: "https://example.test/v1", apiKey: "test-not-a-key" };
}

function codeOf(frame: ResponseFrame): string {
  if (frame.ok) throw new Error("expected an error");
  return frame.error.code;
}

function ok<M extends MethodName>(frame: ResponseFrame): Result<M> {
  if (!frame.ok) throw new Error(`${frame.error.code} ${frame.error.message}`);
  return frame.result as Result<M>;
}

function reply(body: string): ModelEvent[] {
  return [{ type: "text", text: body }, done("end")];
}

function done(stop: Stop): ModelEvent {
  return { type: "done", stop, rawStop: stop, refusal: "", output: [], error: undefined };
}

function events(list: readonly ModelEvent[]): AsyncIterable<ModelEvent> {
  return {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        next(): Promise<IteratorResult<ModelEvent>> {
          const value = list[index];
          if (value === undefined) return Promise.resolve({ done: true, value: undefined });
          index += 1;
          return Promise.resolve({ done: false, value });
        },
      };
    },
  };
}
