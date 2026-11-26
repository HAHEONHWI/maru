import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "../approvals/token.js";
import { callMethod } from "../cli/client.js";
import type { McpClient } from "../connectors/connectors.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { startJoinedDaemon, type JoinedDaemon } from "../join/daemon.js";
import { systemPath } from "../test/system-path.test-util.js";
import type { CommandResult, CommandRunner } from "./runner.js";
import { readSessions } from "./session.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const quiet = () => undefined;
const closers: (() => Promise<void>)[] = [];
const turns: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const close of closers.splice(0).reverse()) await close();
  removeTempHomes();
});

interface Mac {
  readonly daemon: JoinedDaemon;
  readonly dataDir: string;
  readonly commands: { readonly command: string; readonly args: readonly string[]; readonly stdin?: string }[];
  readonly mcpCalls: { readonly name: string; readonly arguments: Record<string, unknown> }[];
}

interface World {
  readonly primary: RunningDaemon;
  readonly device: string;
  readonly mac: Mac;
}

/** A Linux primary that stands for the home server, and a joined daemon that stands for a Mac with fake cua-driver and Aside. */
async function world(): Promise<World> {
  const server = tempHome();
  const primary = await startDaemon({
    dataDir: server.dataDir,
    home: server.home,
    port: 0,
    platform: "linux",
    env: {},
    runEnv: { HOME: server.home, PATH: systemPath() },
    stderr: quiet,
  });
  closers.push(() => primary.close());
  const issued = await callMethod(primary.socketPath, "device.add", { name: "test-mac", kind: "joined", key: randomUUID() });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const home = tempHome();
  const commands: Mac["commands"] = [];
  const mcpCalls: Mac["mcpCalls"] = [];
  const daemon = await startJoinedDaemon({
    dataDir: home.dataDir,
    home: home.home,
    port: 0,
    join: `http://127.0.0.1:${String(primary.port)}`,
    code: issued.code,
    retryMs: 20,
    stderr: quiet,
    runEnv: { HOME: home.home, PATH: systemPath() },
    platform: "darwin",
    desktopRun: fakeDriver(commands),
    desktopMcp: fakeAside(mcpCalls),
  });
  closers.push(() => daemon.close());
  const { devices } = await callMethod(primary.socketPath, "device.list", {});
  const device = devices.find((item) => item.kind === "joined")?.id;
  if (device === undefined) throw new Error("the joined device was not registered");
  await until(() => daemon.status().join?.state === "connected", "the Mac to connect");
  await callMethod(primary.socketPath, "bot.create", { id: "bot-1", name: "Bot" });
  return { primary, device, mac: { daemon, dataDir: home.dataDir, commands, mcpCalls } };
}

function fakeDriver(commands: Mac["commands"]): CommandRunner {
  return (command, args, stdin) => {
    commands.push(stdin === undefined ? { command, args } : { command, args, stdin });
    return Promise.resolve(driverReply(command, args));
  };
}

function driverReply(command: string, args: readonly string[]): CommandResult {
  const ok = (value: unknown): CommandResult => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
  if (command === "aside" && args[0] === "--version") return ok("aside 1.2.3\n");
  if (command !== "cua-driver") return { code: 1, stdout: "", stderr: "" };
  if (args[0] === "--version") return ok("cua-driver 0.62.1\n");
  if (args[1] === "list_apps") return ok({ apps: [{ name: "Finder", pid: 42 }] });
  if (args[1] === "list_windows") return ok({ windows: [{ window_id: 7, pid: 42 }] });
  if (args[1] === "get_window_state") return ok({ tree_markdown: "Finder row" });
  if (args[1] === "get_desktop_state") return ok({ scale_factor: 2, screenshot_base64: PNG });
  if (args[0] === "call") return ok({ ok: true, effect: "confirmed" });
  return { code: 1, stdout: "", stderr: "" };
}

function fakeAside(mcpCalls: Mac["mcpCalls"]): McpClient {
  return {
    listTools() {
      return Promise.resolve({
        ok: true,
        tools: [
          {
            name: "exec",
            title: "exec",
            description: "exec",
            inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
          },
        ],
      });
    },
    callTool(input) {
      mcpCalls.push({ name: input.name, arguments: input.arguments });
      return Promise.resolve({ ok: true, result: { content: [{ type: "text", text: "The settings page lists 2 secret names." }] } });
    },
  };
}

function call(made: World, name: string, args: Record<string, unknown> = {}, env?: NodeJS.ProcessEnv) {
  return callMethod(made.primary.socketPath, "desktop.call", { bot: "bot-1", name, key: randomUUID(), arguments: args }, undefined, env);
}

async function botEnv(made: World): Promise<NodeJS.ProcessEnv> {
  const listed = await callMethod(made.primary.socketPath, "bot.list", {});
  const conversationId = listed.conversations.find((item) => item.bot === "bot-1")?.id;
  if (conversationId === undefined) throw new Error("the bot has no conversation");
  const turnId = randomUUID();
  turns.push(turnId);
  return { [TURN_TOKEN_ENV]: beginTurnToken({ turnId, botId: "bot-1", conversationId }) };
}

async function until(check: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("a server-hosted bot's desktop on a joined Mac", () => {
  it("starts no container on the primary and stores a session that names the Mac", async () => {
    const made = await world();
    const started = await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    expect(started).toMatchObject({ bot: "bot-1", device: made.device, state: "running", viewPort: 0 });
    expect((await readSessions(made.primary.dataDir))[0]?.backend).toBe("remote");
    expect(made.mac.commands).toEqual([]);
  });

  it("sends computer-use tools to cua-driver on the Mac", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    const shot = await call(made, "snapshot", { app: "Finder" });
    expect(shot).toMatchObject({ ok: true, text: "Finder row", viewPath: null });
    const typed = await call(made, "type", { text: "hello" });
    expect(typed.ok).toBe(true);
    const tools = made.mac.commands.filter((entry) => entry.command === "cua-driver" && entry.args[0] === "call").map((entry) => entry.args[1]);
    expect(tools).toEqual(expect.arrayContaining(["list_apps", "list_windows", "get_window_state", "type_text"]));
    expect(made.mac.commands.some((entry) => entry.command === "docker")).toBe(false);
    expect((await readSessions(made.mac.dataDir))[0]).toMatchObject({ bot: "bot-1", backend: "mac", state: "running" });
  });

  it("brings a screenshot back to the primary's media store", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    const shot = await call(made, "screenshot");
    expect(shot.ok).toBe(true);
    expect(shot.text).toBe("screenshot scale 2");
    expect(shot.text).not.toContain(PNG);
    expect(shot.media).not.toBeNull();
  });

  it("hands a task to Aside over MCP on the Mac and returns its report", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    const done = await call(made, "task", { task: "List the secret names on the settings page", url: "https://example.com/settings" });
    expect(done).toMatchObject({ ok: true, text: "The settings page lists 2 secret names." });
    expect(made.mac.mcpCalls).toEqual([
      { name: "exec", arguments: { prompt: "List the secret names on the settings page\n\nStart at https://example.com/settings" } },
    ]);
  });

  it("stops a bot's task that would publish, before anything reaches the Mac", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    const env = await botEnv(made);
    await expect(call(made, "task", { task: "Publish the draft release" }, env)).rejects.toMatchObject({ code: "confirmation_required" });
    expect(made.mac.mcpCalls).toEqual([]);
    const read = await call(made, "task", { task: "Read the release notes" }, env);
    expect(read.ok).toBe(true);
    expect(made.mac.mcpCalls).toHaveLength(1);
  });

  it("says the Mac is offline when it is", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    await made.mac.daemon.close();
    await expect(call(made, "snapshot")).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("device test-mac is offline") as string,
    });
    await expect(
      callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("stops the Mac's session when the primary stops the desktop", async () => {
    const made = await world();
    await callMethod(made.primary.socketPath, "desktop.start", { bot: "bot-1", device: made.device, key: randomUUID() });
    await call(made, "snapshot");
    const stopped = await callMethod(made.primary.socketPath, "desktop.stop", { bot: "bot-1", key: randomUUID() });
    expect(stopped.state).toBe("stopped");
    expect((await readSessions(made.mac.dataDir))[0]?.state).toBe("stopped");
    await expect(call(made, "snapshot")).rejects.toMatchObject({ code: "unavailable" });
  });
});
