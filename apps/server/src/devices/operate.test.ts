import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "../approvals/token.js";
import { callMethod } from "../cli/client.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import type { McpClient } from "../connectors/connectors.js";
import type { CommandRunner } from "../desktop/runner.js";
import { deviceAsks } from "../join/ask.js";
import { startJoinedDaemon, type JoinedDaemon } from "../join/daemon.js";
import type { Services } from "../protocol/dispatch.js";
import { systemPath } from "../test/system-path.test-util.js";

const SECRET = "piped-secret-value-9f3a";
const TOKEN = `ghp_${"b".repeat(30)}`;

const running: { close(): Promise<void> }[] = [];
const turns: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const daemon of running.splice(0).reverse()) await daemon.close();
  removeTempHomes();
});

interface Primary {
  readonly daemon: RunningDaemon;
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly url: string;
  readonly log: string[];
  readonly runs: string[];
}

async function startPrimary(): Promise<Primary> {
  const { home, dataDir } = tempHome();
  const held: { services?: Services } = {};
  const log: string[] = [];
  const runs: string[] = [];
  const desktopRun: CommandRunner = (command, args) => {
    runs.push(`${command} ${args.join(" ")}`);
    return Promise.resolve({ code: 1, stdout: "", stderr: "the primary does not run a desktop" });
  };
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    env: {},
    stderr: (line) => {
      log.push(line);
    },
    desktopRun,
    ready: (services) => {
      held.services = services;
    },
  });
  running.push(daemon);
  if (held.services === undefined) throw new Error("the primary did not start");
  return { daemon, db: held.services.db, dataDir, url: `http://127.0.0.1:${String(daemon.port)}`, log, runs };
}

interface FakeMac {
  readonly run: CommandRunner;
  readonly mcp: McpClient;
  readonly commands: string[];
  readonly tasks: string[];
}

function fakeMac(): FakeMac {
  const commands: string[] = [];
  const tasks: string[] = [];
  const run: CommandRunner = (command, args) => {
    commands.push([command, ...args].join(" "));
    if (command === "cua-driver" && args[0] === "--version") {
      return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n", stderr: "" });
    }
    if (command === "aside" && args[0] === "--version") {
      return Promise.resolve({ code: 0, stdout: "aside 1.0.0\n", stderr: "" });
    }
    if (command === "cua-driver" && args[0] === "call") {
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ ok: true, data: { tree_markdown: "e1 button Settings" } }),
        stderr: "",
      });
    }
    return Promise.resolve({ code: 1, stdout: "", stderr: "unexpected command" });
  };
  const mcp: McpClient = {
    listTools() {
      return Promise.resolve({
        ok: true,
        tools: [
          {
            name: "exec",
            title: "Exec",
            description: "Hand a task to Aside",
            inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
          },
        ],
      });
    },
    callTool(input) {
      const prompt = input.arguments["prompt"];
      tasks.push(typeof prompt === "string" ? prompt : "");
      return Promise.resolve({
        ok: true,
        result: { content: [{ type: "text", text: `opened the settings page ${TOKEN}` }] },
      });
    },
  };
  return { run, mcp, commands, tasks };
}

async function startMac(primary: Primary, mac: FakeMac): Promise<JoinedDaemon & { readonly device: string; readonly home: string; readonly log: string[] }> {
  const { home, dataDir } = tempHome();
  const issued = await callMethod(primary.daemon.socketPath, "device.add", { name: "mac", kind: "joined", key: randomUUID() });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const log: string[] = [];
  const daemon = await startJoinedDaemon({
    dataDir,
    home,
    port: 0,
    join: primary.url,
    code: issued.code,
    retryMs: 20,
    stderr: (line) => {
      log.push(line);
    },
    platform: "darwin",
    runEnv: { PATH: systemPath(), HOME: home },
    desktopRun: mac.run,
    desktopMcp: mac.mcp,
  });
  running.push(daemon);
  const device = daemon.status().join?.device;
  if (device === undefined) throw new Error("no device id");
  const asks = deviceAsks(primary.db);
  await until(() => asks.online(device), "the Mac to connect");
  return { ...daemon, device, home, log };
}

function botEnv(primary: Primary, conversationId: string): NodeJS.ProcessEnv {
  const turnId = randomUUID();
  turns.push(turnId);
  const token = beginTurnToken({ turnId, botId: "bot-1", conversationId });
  return { MARU_HOME: primary.dataDir, [TURN_TOKEN_ENV]: token };
}

async function conversationOf(primary: Primary): Promise<string> {
  const listed = await callMethod(primary.daemon.socketPath, "bot.list", {});
  const conversation = listed.conversations.find((item) => item.bot === "bot-1")?.id;
  if (conversation === undefined) throw new Error("missing conversation");
  return conversation;
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function stop(daemon: { close(): Promise<void> }): Promise<void> {
  running.splice(running.indexOf(daemon), 1);
  await daemon.close();
}

function storedText(db: DatabaseSync): string {
  const queries = [
    "SELECT text, data, raw FROM messages",
    "SELECT target FROM audit",
    "SELECT type, ref FROM events",
    "SELECT summary, detail FROM approvals",
  ];
  return queries.map((sql) => JSON.stringify(db.prepare(sql).all())).join("\n");
}

async function logFile(dataDir: string): Promise<string> {
  try {
    return await readFile(join(dataDir, "logs", "daemon.log"), "utf8");
  } catch {
    return "";
  }
}

describe("a bot on the server works on a joined Mac", () => {
  it("runs exec, a pipe, find, read, cua-driver, and Aside on the Mac, and keeps the secret out", async () => {
    const primary = await startPrimary();
    const mac = fakeMac();
    const joined = await startMac(primary, mac);
    await writeFile(join(joined.home, "secret.txt"), `${SECRET}\n`);
    await writeFile(join(joined.home, "marker.txt"), "from-mac\n");
    await writeFile(join(joined.home, "AuthKey_TEST.p8"), "key\n");
    await writeFile(join(joined.home, "config.toml"), "name = \"test\"\npassword = hunter-two\n");

    await callMethod(primary.daemon.socketPath, "bot.create", { id: "bot-1", name: "Test bot" });
    const env = botEnv(primary, await conversationOf(primary));
    const call = <M extends "device.exec" | "device.find" | "device.read" | "desktop.start" | "desktop.call">(
      method: M,
      params: Parameters<typeof callMethod<M>>[2],
    ) => callMethod(primary.daemon.socketPath, method, params, undefined, env);

    const echoed = await call("device.exec", { device: joined.device, command: ["cat", join(joined.home, "marker.txt")] });
    expect(echoed.stdout).toBe("from-mac\n");

    const piped = await call("device.exec", {
      device: joined.device,
      command: ["cat"],
      stdinFrom: "~/secret.txt",
    });
    expect(piped.exitCode).toBe(0);
    expect(JSON.stringify(piped)).not.toContain(SECRET);

    const found = await call("device.find", { device: joined.device, glob: "AuthKey_*.p8" });
    expect(found.paths).toEqual([join(joined.home, "AuthKey_TEST.p8")]);

    const read = await call("device.read", { device: joined.device, path: "~/config.toml" });
    expect(read.text).toContain("name = \"test\"");
    expect(read.text).not.toContain("hunter-two");

    const started = await call("desktop.start", { bot: "bot-1", device: joined.device, key: randomUUID() });
    expect(started.state).toBe("running");
    const shot = await call("desktop.call", { bot: "bot-1", name: "snapshot", key: randomUUID() });
    expect(shot.ok).toBe(true);
    expect(shot.text).toContain("Settings");
    expect(mac.commands.some((line) => line.startsWith("cua-driver call"))).toBe(true);

    const task = await call("desktop.call", {
      bot: "bot-1",
      name: "task",
      key: randomUUID(),
      arguments: { task: "open the settings page", url: "https://example.com/settings" },
    });
    expect(task.ok).toBe(true);
    expect(task.text).toContain("opened the settings page");
    expect(task.text).not.toContain(TOKEN);
    expect(mac.tasks).toEqual(["open the settings page\n\nStart at https://example.com/settings"]);
    expect(mac.commands.some((line) => line.startsWith("aside --version"))).toBe(true);
    expect(primary.runs.some((line) => /cua-driver|aside|docker/.test(line))).toBe(false);

    const beforePay = mac.tasks.length;
    await expect(
      call("desktop.call", { bot: "bot-1", name: "task", key: randomUUID(), arguments: { task: "pay the open invoice" } }),
    ).rejects.toThrow(/needs approval/);
    expect(mac.tasks).toHaveLength(beforePay);

    const blob = [
      JSON.stringify({ echoed, piped, found, read, shot, task }),
      primary.log.join(""),
      joined.log.join(""),
      storedText(primary.db),
      await logFile(primary.dataDir),
      await logFile(joined.dataDir),
    ].join("\n");
    expect(blob).not.toContain(SECRET);
    expect(blob).not.toContain(TOKEN);
    expect(blob).not.toContain("hunter-two");
  });

  it("says the Mac is offline and how to wait", async () => {
    const primary = await startPrimary();
    const joined = await startMac(primary, fakeMac());
    const device = joined.device;
    await stop(joined);
    await until(() => !deviceAsks(primary.db).online(device), "the primary to see the drop");
    await expect(
      callMethod(primary.daemon.socketPath, "device.exec", { device, command: ["echo", "ok"] }),
    ).rejects.toThrow(/device mac is offline[\s\S]*--wait <seconds>/);
  });
});
