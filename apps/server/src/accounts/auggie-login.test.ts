import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { bootCopilotWorld, closeCopilotWorlds, until, type CopilotWorld } from "../workers/copilot-world.test-util.js";

const ACCESS = "test-auggie-access-0123456789";
const SESSION = { accessToken: ACCESS, tenantURL: "https://tenant.example.com/", scopes: ["read", "write"] };
const SESSION_JSON = JSON.stringify(SESSION);
const PRETTY_JSON = `${JSON.stringify(SESSION, null, 2)}\n`;
const PASSPHRASE = "a synthetic test passphrase";
const ROUTES =
  "Auggie has no sign-in that Maru Server can run; run auggie login on that device, or paste the session JSON that auggie token print shows with maru account signin";

afterEach(async () => {
  await closeCopilotWorlds();
});

function bootAuggieWorld(installed = true): Promise<CopilotWorld> {
  return bootCopilotWorld(installed, "hang", "auggie");
}

function phases(world: CopilotWorld): readonly unknown[] {
  return world.frames.flatMap((frame) => {
    if (frame.event !== "account.signIn") return [];
    expect(frame.data).toMatchObject({ account: world.primary, engine: "auggie", signIn: expect.stringMatching(/^sgn-/) as unknown });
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

describe("Auggie sign-in driven by Maru Server", () => {
  it("refuses a device sign-in and names the two working routes", async () => {
    const world = await bootAuggieWorld();
    const expected = `${ROUTES} ${world.primary} --engine auggie --api-key`;
    await expect(callMethod(world.daemon.socketPath, "account.signIn", { id: world.primary, engine: "auggie" })).rejects.toMatchObject({
      code: "unavailable",
      message: expected,
    });
    await expect(callMethod(world.daemon.socketPath, "account.signIn.wait", { id: world.primary, engine: "auggie" })).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(callMethod(world.daemon.socketPath, "account.signIn.cancel", { id: world.primary, engine: "auggie" })).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(world.record.spawned).toEqual([]);
    expect(phases(world)).toEqual([]);

    const cli = await run(["account", "signin", world.primary, "--engine", "auggie"], { ...world.cli, open: () => false, stderr: () => undefined });
    expect(cli.exitCode).not.toBe(0);
    expect(cli.stderr).toContain(expected);
  });

  it("refuses a sign-in on any device but the primary", async () => {
    const world = await bootAuggieWorld();
    await expect(
      callMethod(world.daemon.socketPath, "account.signIn.key", { id: "nobody", engine: "auggie", apiKey: SESSION_JSON }),
    ).rejects.toThrow(/no device nobody/);
  });

  it("refuses a value that is not a session JSON object without echoing it", async () => {
    const world = await bootAuggieWorld();
    expect(await run(["unlock"], { ...world.cli, stdinText: PASSPHRASE })).toMatchObject({ exitCode: 0 });
    for (const apiKey of [ACCESS, `["${ACCESS}"]`]) {
      const failure = callMethod(world.daemon.socketPath, "account.signIn.key", { id: world.primary, engine: "auggie", apiKey });
      await expect(failure).rejects.toMatchObject({
        code: "invalid_params",
        message: "the Auggie token is the session JSON that auggie token print shows",
      });
    }
    expect(phases(world)).toEqual([
      { phase: "preparing" },
      { phase: "failed", reason: "the Auggie token is the session JSON that auggie token print shows" },
      { phase: "preparing" },
      { phase: "failed", reason: "the Auggie token is the session JSON that auggie token print shows" },
    ]);
    expect(await world.daemon.secrets.get("engine:auggie")).toBeNull();
    expect(JSON.stringify(world.frames)).not.toContain(ACCESS);
    expect(world.logs.join("")).not.toContain(ACCESS);
  });

  it("seals the session JSON as AUGMENT_SESSION_AUTH for Auggie Workers only, and never leaks it", async () => {
    const world = await bootAuggieWorld();
    await expect(
      callMethod(world.daemon.socketPath, "account.signIn.key", { id: world.primary, engine: "auggie", apiKey: SESSION_JSON }),
    ).rejects.toMatchObject({ code: "no_key_source" });
    expect(await run(["unlock"], { ...world.cli, stdinText: PASSPHRASE })).toMatchObject({ exitCode: 0 });

    const cli = await run(["account", "signin", "primary", "--engine", "auggie", "--api-key"], { ...world.cli, stdinText: PRETTY_JSON, stderr: () => undefined });
    expect(cli).toMatchObject({ exitCode: 0, stdout: "sealed the Auggie token on primary\n" });
    expect(await world.daemon.secrets.get("engine:auggie")).toBe(SESSION_JSON);
    expect(await world.daemon.secrets.get("engine:copilot")).toBeNull();
    expect(phases(world)).toEqual([{ phase: "preparing" }, { phase: "failed", reason: expect.stringMatching(/^no sealing key/) as unknown }, { phase: "preparing" }, { phase: "done" }]);
    const refused = await run(["account", "signin", "primary", "--engine", "auggie", `--api-key=${SESSION_JSON}`], world.cli);
    expect(refused.exitCode).not.toBe(0);

    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-token",
      title: "Token worker",
      kind: "local-agent",
      prompt: "TOOL please",
      bot: "bot-1",
      engine: "auggie",
      folder: world.work,
    });
    const envMark = join(world.marks, "env");
    await until(() => (existsSync(envMark) ? readFileSync(envMark, "utf8") : ""), (value) => value.length > 0, "the agent to read its environment");
    expect(readFileSync(envMark, "utf8")).toBe(SESSION_JSON);
    await until(
      async () => (await callMethod(world.daemon.socketPath, "worker.list", { bot: "bot-1" })).workers[0]?.status,
      (status) => status === "done",
      "the turn to end",
    );

    const database = new DatabaseSync(join(world.dataDir, DATABASE_FILENAME), { readOnly: true });
    const rows = ["events", "workers", "messages", "agents"].map((table) => JSON.stringify(database.prepare(`SELECT * FROM ${table}`).all()));
    database.close();
    const places = [
      readFileSync(join(world.fakeDir, "argv"), "utf8"),
      ...rows,
      JSON.stringify(world.frames),
      JSON.stringify(cli),
      JSON.stringify(refused),
      world.logs.join(""),
      ...filesUnder(world.dataDir).map((path) => readFileSync(path).toString("latin1")),
    ];
    for (const text of places) expect(text).not.toContain(ACCESS);
  });

  it("names Auggie among the engines that sign in with a key", async () => {
    const world = await bootAuggieWorld();
    await expect(
      callMethod(world.daemon.socketPath, "account.signIn.key", { id: world.primary, engine: "claude", apiKey: SESSION_JSON }),
    ).rejects.toThrow("only Codex, Cursor CLI, GitHub Copilot, Auggie, Kiro and Grok Build sign in with a key");
  });
});
