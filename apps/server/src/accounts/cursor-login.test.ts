import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { ENGINES, readSignIn, type Runner } from "../engines/worker.js";
import {
  CURSOR_LOGIN_URL,
  CURSOR_SIGNED_IN,
  CURSOR_SIGNED_OUT,
  bootCopilotWorld,
  closeCopilotWorlds,
  until,
  type CopilotWorld,
} from "../workers/copilot-world.test-util.js";
import { deviceCodeIn, signInLinkIn } from "./device-code-login.js";

const TOKEN = "test-cursor-api-key-0123456789";
const PASSPHRASE = "a synthetic test passphrase";

const LOGIN_OUTPUT = [
  "Starting login process...",
  "Authenticating with Cursor...",
  "Waiting for browser authentication...",
  `Open a browser and navigate to this link: ${CURSOR_LOGIN_URL}`,
  "",
].join("\r\n");

afterEach(async () => {
  await closeCopilotWorlds();
});

function phases(world: CopilotWorld): readonly unknown[] {
  return world.frames.flatMap((frame) => {
    if (frame.event !== "account.signIn") return [];
    expect(frame.data).toMatchObject({ account: world.primary, engine: "cursor", signIn: expect.stringMatching(/^sgn-/) as unknown });
    const { signIn: _id, account: _account, engine: _engine, ...rest } = frame.data;
    return [rest];
  });
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) return filesUnder(path);
    return stat.isFile() ? [path] : [];
  });
}

function statusRunner(stdout: string, code: number | null = 0): Runner {
  return () => Promise.resolve({ code, stdout });
}

async function cursorAgent(world: CopilotWorld): Promise<unknown> {
  const { agents } = await callMethod(world.daemon.socketPath, "agent.list", { device: world.primary, refresh: true });
  return agents.find((agent) => agent.name === "cursor");
}

describe("Cursor CLI sign-in driven by Maru Server", () => {
  it("reads the one link of cursor-agent login, while a code-printing engine still waits for its code", () => {
    expect(signInLinkIn(LOGIN_OUTPUT)).toEqual({ url: CURSOR_LOGIN_URL });
    expect(deviceCodeIn(LOGIN_OUTPUT)).toBeNull();
    expect(signInLinkIn(LOGIN_OUTPUT.slice(0, LOGIN_OUTPUT.indexOf("&mode")))).toBeNull();
    const codeFirst = "To sign in, open https://auth.example.com/login/device and enter the code ";
    expect(deviceCodeIn(codeFirst)).toBeNull();
    expect(deviceCodeIn(`${codeFirst}ABCD-1234.\r\n`)).toEqual({ url: "https://auth.example.com/login/device", userCode: "ABCD-1234" });
  });

  it("reads isAuthenticated from cursor-agent status --format json and nothing else", async () => {
    expect(ENGINES.cursor.signInArgs).toEqual(["status", "--format", "json"]);
    expect(await readSignIn(ENGINES.cursor, statusRunner(`${CURSOR_SIGNED_OUT}\n`))).toBe("signed-out");
    expect(await readSignIn(ENGINES.cursor, statusRunner(`${CURSOR_SIGNED_IN}\n`))).toBe("signed-in");
    expect(await readSignIn(ENGINES.cursor, statusRunner(CURSOR_SIGNED_IN, 1))).toBe("signed-in");
    expect(await readSignIn(ENGINES.cursor, statusRunner('{"status":"authenticated"}'))).toBe("unknown");
    expect(await readSignIn(ENGINES.cursor, statusRunner('{"isAuthenticated":"yes"}'))).toBe("unknown");
    expect(await readSignIn(ENGINES.cursor, statusRunner("Not logged in\n"))).toBe("unknown");
    expect(await readSignIn(ENGINES.cursor, statusRunner("", null))).toBe("unknown");
  });

  it("runs cursor-agent login with NO_OPEN_BROWSER=1, sends the phases with no user code, and the agent turns signed in", async () => {
    const world = await bootCopilotWorld(true, "approve", "cursor");
    expect(await cursorAgent(world)).toMatchObject({ version: "1.0.0-test", signedIn: false });
    const started = await callMethod(world.daemon.socketPath, "account.signIn", { id: world.primary, engine: "cursor" }, 30_000);
    expect(started).toEqual({ url: CURSOR_LOGIN_URL, signIn: expect.stringMatching(/^sgn-/) as unknown });
    expect(world.record.spawned[0]).toMatchObject({ file: join(world.box, "bin", "cursor-agent"), args: ["login"] });
    expect(world.record.spawned[0]?.env["NO_OPEN_BROWSER"]).toBe("1");
    const finished = await callMethod(world.daemon.socketPath, "account.signIn.wait", { id: world.primary, engine: "cursor" }, 60_000);
    expect(finished).toEqual({ outcome: "ok" });
    expect(readFileSync(join(world.fakeDir, "no-open-browser"), "utf8")).toBe("1");
    expect(phases(world)).toEqual([
      { phase: "preparing" },
      { phase: "waiting-for-browser", url: CURSOR_LOGIN_URL },
      { phase: "verifying" },
      { phase: "done" },
    ]);
    expect(readFileSync(join(world.fakeDir, "argv"), "utf8")).toContain("status --format json\n");
    expect(await cursorAgent(world)).toMatchObject({ signedIn: true });
  });

  it("fails verifying when cursor-agent status still says signed out after the login exits", async () => {
    const world = await bootCopilotWorld(true, "unsigned", "cursor");
    await callMethod(world.daemon.socketPath, "account.signIn", { id: world.primary, engine: "cursor" }, 30_000);
    const finished = await callMethod(world.daemon.socketPath, "account.signIn.wait", { id: world.primary, engine: "cursor" }, 60_000);
    const reason = "Cursor CLI finished the sign-in but cursor-agent status --format json still reports it signed out";
    expect(finished).toEqual({ outcome: "failed", error: reason });
    expect(phases(world)).toEqual([
      { phase: "preparing" },
      { phase: "waiting-for-browser", url: CURSOR_LOGIN_URL },
      { phase: "verifying" },
      { phase: "failed", reason },
    ]);
    expect(await cursorAgent(world)).toMatchObject({ signedIn: false });
  });

  it("reports a failed CLI in its own words, cancels, refuses a code, and names every path when cursor-agent is missing", async () => {
    const world = await bootCopilotWorld(true, "deny", "cursor");
    await callMethod(world.daemon.socketPath, "account.signIn", { id: world.primary, engine: "cursor" }, 30_000);
    const denied = await callMethod(world.daemon.socketPath, "account.signIn.wait", { id: world.primary, engine: "cursor" }, 60_000);
    expect(denied).toEqual({ outcome: "failed", error: "Error: the device code expired" });

    const open = await bootCopilotWorld(true, "hang", "cursor");
    await callMethod(open.daemon.socketPath, "account.signIn", { id: open.primary, engine: "cursor" }, 30_000);
    await expect(
      callMethod(open.daemon.socketPath, "account.signIn.code", { id: open.primary, engine: "cursor", code: "test-code-0123" }),
    ).rejects.toThrow(/Cursor CLI device sign-in takes no code/);
    expect(await callMethod(open.daemon.socketPath, "account.signIn.cancel", { id: open.primary, engine: "cursor" })).toEqual({});
    expect(await open.record.exits[0]).toBe(143);
    expect(phases(open).at(-1)).toEqual({ phase: "failed", reason: "the sign-in was cancelled" });

    const missing = await bootCopilotWorld(false, "hang", "cursor");
    const bin = join(missing.box, "bin");
    const error = await callMethod(missing.daemon.socketPath, "account.signIn", { id: missing.primary, engine: "cursor" }).catch((caught: unknown) => caught);
    const message = error instanceof Error ? error.message : "";
    expect(message).toMatch(/^Cursor CLI isn't installed on this device\.\nChecked: /);
    for (const path of [
      join(bin, "cursor-agent"),
      "/usr/bin/cursor-agent",
      "/bin/cursor-agent",
      "~/.local/bin/cursor-agent",
      "/opt/homebrew/bin/cursor-agent",
      "/usr/local/bin/cursor-agent",
      "~/.npm-global/bin/cursor-agent",
    ]) {
      expect(message).toContain(path);
    }
    expect(message).not.toContain(missing.home);
    expect(message).not.toMatch(/\/agent(,|$)/);
    expect(phases(missing)).toEqual([{ phase: "preparing" }, { phase: "failed", reason: message }]);
  });

  it("signs in from maru account signin --engine cursor and shows the page without a code", async () => {
    const world = await bootCopilotWorld(true, "approve", "cursor");
    const prompts: string[] = [];
    const result = await run(["account", "signin", "primary", "--engine", "cursor"], {
      ...world.cli,
      open: () => false,
      stderr: (line) => prompts.push(line),
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: "signed in Cursor CLI on primary\n" });
    expect(prompts.join("")).toContain(`Open this page on any device, and sign in:\n${CURSOR_LOGIN_URL}\n`);
    expect(prompts.join("")).not.toContain("enter the code");

    const open = await bootCopilotWorld(true, "hang", "cursor");
    await callMethod(open.daemon.socketPath, "account.signIn", { id: open.primary, engine: "cursor" }, 30_000);
    expect(await run(["account", "signin", "primary", "--engine", "cursor", "--cancel"], open.cli)).toMatchObject({ exitCode: 0 });
    expect(await open.record.exits[0]).toBe(143);
  });

  it("seals the API key as engine:cursor, hands it to the Cursor Worker as CURSOR_API_KEY, and nowhere else", async () => {
    const world = await bootCopilotWorld(true, "hang", "cursor");
    expect(await run(["unlock"], { ...world.cli, stdinText: PASSPHRASE })).toMatchObject({ exitCode: 0 });
    const sealed = await callMethod(world.daemon.socketPath, "account.signIn.key", { id: world.primary, engine: "cursor", apiKey: TOKEN });
    expect(sealed).toEqual({ outcome: "ok" });
    expect(phases(world)).toEqual([{ phase: "preparing" }, { phase: "done" }]);
    expect(await world.daemon.secrets.get("engine:cursor")).toBe(TOKEN);
    expect(await world.daemon.secrets.get("engine:grok")).toBeNull();

    const cli = await run(["account", "signin", "primary", "--engine", "cursor", "--api-key"], { ...world.cli, stdinText: `${TOKEN}\n` });
    expect(cli).toMatchObject({ exitCode: 0, stdout: "sealed the Cursor CLI token on primary\n" });
    writeFileSync(join(world.fakeDir, "signed-in"), "");

    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-cursor-key",
      title: "Key worker",
      kind: "local-agent",
      prompt: "TOOL please",
      bot: "bot-1",
      engine: "cursor",
      folder: world.work,
    });
    const seen = await until(
      () => {
        try {
          return readFileSync(join(world.marks, "env"), "utf8");
        } catch {
          return "";
        }
      },
      (value) => value.length > 0,
      "the agent to read its environment",
    );
    expect(seen).toBe(TOKEN);
    await until(
      async () => (await callMethod(world.daemon.socketPath, "worker.list", { bot: "bot-1" })).workers[0]?.status,
      (status) => status === "done",
      "the turn to end",
    );

    const database = new DatabaseSync(join(world.dataDir, DATABASE_FILENAME), { readOnly: true });
    const rows = ["events", "workers", "messages"].map((table) => JSON.stringify(database.prepare(`SELECT * FROM ${table}`).all()));
    database.close();
    const places = [
      readFileSync(join(world.fakeDir, "argv"), "utf8"),
      ...rows,
      JSON.stringify(world.frames),
      JSON.stringify(cli),
      world.logs.join(""),
      ...filesUnder(world.dataDir).map((path) => readFileSync(path).toString("latin1")),
    ];
    for (const text of places) expect(text).not.toContain(TOKEN);
  });
});
