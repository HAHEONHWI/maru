import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import {
  addConnection,
  addConnector,
  testConnection,
} from "../connectors/connectors.js";
import { removeTempHomes } from "../daemon/temp-home.test-util.js";
import {
  API_KEY,
  carry,
  countsOf,
  serve,
  sourceWithData,
  SSH_REACH,
  stopDaemon,
  stopDaemons,
  targetSide,
  type Bend,
  type Daemon,
} from "./move.test-util.js";
import { receiveBundle } from "./receive.js";

const HELD =
  "This device holds a copy of the main device and waits for the hand-over.";

afterEach(async () => {
  await stopDaemons();
  removeTempHomes();
});

describe("carrying the main device to a target", () => {
  it("restores the same data on the target, holds it, and opens the secrets under the target's key", async () => {
    const target = targetSide();
    const source = await sourceWithData(target);
    await addPluginConnector(source);

    const checked = await callMethod(
      source.daemon.socketPath,
      "primary.check",
      {
        target: "dev-ssh",
        reach: SSH_REACH,
      },
    );
    expect(checked.blockers).toEqual([]);
    expect(checked.secrets).toEqual({ carry: true, lost: [] });

    const moved = await carry(source, "move-1");
    expect(moved).toMatchObject({ id: "move-1", phase: "carried" });

    const held = target.daemon;
    if (held === null) throw new Error("receive did not start the target");
    expect(countsOf(target.dataDir)).toEqual(countsOf(source.dataDirPath));
    expect(countsOf(target.dataDir)).toMatchObject({
      bots: 1,
      conversations: 1,
      routines: 1,
    });
    expect(existsSync(join(target.dataDir, "skills", "test-skill"))).toBe(true);
    expect(await held.services.secrets.get("acct-key")).toBe(API_KEY);
    expect(held.services.secrets.source()).toBe("systemd");
    const tested = await testConnection(
      held.services.db,
      held.services.secrets,
      held.services.mcp,
      "sample-1",
      new Date().toISOString(),
    );
    expect(tested.outcome).toBe("ok");
    const pluginDir = join(target.dataDir, "plugins", "sample");
    expect(readFileSync(join(pluginDir, "cwd.txt"), "utf8")).toBe(
      realpathSync(pluginDir),
    );
    expect(existsSync(`${target.dataDir}.arrive`)).toBe(false);

    const devices = (
      await callMethod(held.daemon.socketPath, "device.list", {})
    ).devices;
    expect(devices.find((device) => device.id === "dev-ssh")?.kind).toBe(
      "primary",
    );
    expect(devices.find((device) => device.id === source.primary)?.kind).toBe(
      "joined",
    );

    expect(
      await callMethod(held.daemon.socketPath, "primary.status", {}),
    ).toMatchObject({ move: { id: "move-1", phase: "carried" } });
    expect(
      (await callMethod(held.daemon.socketPath, "bot.list", {})).bots,
    ).toHaveLength(1);
    await expect(
      callMethod(held.daemon.socketPath, "bot.create", {
        id: "bot-2",
        name: "Other",
      }),
    ).rejects.toMatchObject({ code: "unavailable", message: HELD });
    expect(held.services.move.refusal()).toBe(HELD);

    const [bundle] = target.bundles;
    expect(bundle?.includes(API_KEY)).toBe(false);
    for (const file of filesUnder(target.dataDir))
      if (!file.endsWith("secrets.enc"))
        expect(readFileSync(file).includes(API_KEY)).toBe(false);
    for (const file of filesUnder(source.dataDirPath))
      if (!file.endsWith("secrets.enc"))
        expect(readFileSync(file).includes(API_KEY)).toBe(false);
  });

  it("ends in the same state when prepare and receive run a second time", async () => {
    const target = targetSide();
    const source = await sourceWithData(target);
    await carry(source, "move-1");
    source.services.move.cancel("a second run in this test");

    const again = await carry(source, "move-2");
    expect(again).toMatchObject({ id: "move-2", phase: "carried" });
    expect(countsOf(target.dataDir)).toEqual(countsOf(source.dataDirPath));
    expect(await target.daemon?.services.secrets.get("acct-key")).toBe(API_KEY);
  });

  it.each([
    ["a wrong token", { token: () => "wrong" }, "HTTP 401"],
    ["a wrong move id", { move: () => "move-other" }, "not move-other"],
    [
      "a changed blob",
      { bundle: flipSealedByte },
      "do not open with this move's key",
    ],
  ] satisfies [string, Bend, string][])(
    "refuses %s and leaves the target's data unchanged",
    async (_name, bend, reason) => {
      const target = targetSide();
      const source = await sourceWithData(target, bend);
      const moved = await carry(source, "move-1");
      expect(moved.phase).toBe("cancelled");
      expect(moved.reason).toContain(reason);
      expect(existsSync(target.dataDir)).toBe(false);
      expect(target.daemon).toBeNull();
      await callMethod(source.daemon.socketPath, "bot.create", {
        id: "bot-2",
        name: "Source writes again",
      });
    },
  );

  it("refuses a target that already holds another main device's data", async () => {
    const target = targetSide();
    const other = await serve(target.dataDir, target.home);
    await callMethod(other.daemon.socketPath, "bot.create", {
      id: "bot-other",
      name: "Other",
    });
    await stopDaemon(other.daemon);
    const before = countsOf(target.dataDir);
    const source = await sourceWithData(target);

    const checked = await callMethod(
      source.daemon.socketPath,
      "primary.check",
      {
        target: "dev-ssh",
        reach: SSH_REACH,
      },
    );
    expect(checked.blockers).toEqual([
      {
        on: "target",
        text: "test-box already holds a main device with its own data. Maru never overwrites it.",
      },
    ]);
    await expect(
      callMethod(source.daemon.socketPath, "primary.move", {
        id: "move-1",
        target: "dev-ssh",
        reach: SSH_REACH,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      receiveBundle({
        dataDir: target.dataDir,
        move: "move-1",
        from: "http://127.0.0.1:1/move/move-1/bundle",
        token: "unused",
        service: {
          stop: () => Promise.resolve(),
          start: () => Promise.resolve(),
        },
      }),
    ).rejects.toThrow("already holds a main device");
    expect(countsOf(target.dataDir)).toEqual(before);
  });

  it("carries no sealed blob to a target that cannot seal unattended, and needs withoutSecrets", async () => {
    const target = targetSide();
    const source = await sourceWithData(target, { sealing: "none" });

    const checked = await callMethod(
      source.daemon.socketPath,
      "primary.check",
      {
        target: "dev-ssh",
        reach: SSH_REACH,
      },
    );
    expect(checked.secrets).toEqual({
      carry: false,
      lost: ["account Test key", "hook Pull requests"],
    });
    await expect(
      callMethod(source.daemon.socketPath, "primary.move", {
        id: "move-1",
        target: "dev-ssh",
        reach: SSH_REACH,
      }),
    ).rejects.toMatchObject({ code: "confirmation_required" });
    await expect(
      callMethod(source.daemon.socketPath, "primary.move", {
        id: "move-1",
        target: "dev-ssh",
        reach: SSH_REACH,
      }),
    ).rejects.toThrow("account Test key, hook Pull requests");
    expect(
      (await callMethod(source.daemon.socketPath, "primary.status", {})).move,
    ).toBeNull();

    const moved = await carry(source, "move-1", true);
    expect(moved.phase).toBe("carried");
    expect(target.bundles[0]?.includes("move/secrets.sealed")).toBe(false);
    expect(await target.daemon?.services.secrets.get("acct-key")).toBeNull();
    expect(existsSync(`${target.dataDir}.arrive`)).toBe(false);
  });
});

/** A plugin's stdio connector whose folder is stored relative to the data directory. */
async function addPluginConnector(source: Daemon): Promise<void> {
  const pluginDir = join(source.services.dataDir, "plugins", "sample");
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "serve.mjs"), serveScript());
  const now = new Date().toISOString();
  addConnector(
    source.services.db,
    {
      id: "sample",
      title: "Sample",
      auth: "none",
      target: {
        transport: "stdio",
        command: process.execPath,
        args: ["serve.mjs"],
        cwd: "plugins/sample",
      },
    },
    now,
  );
  await addConnection(
    source.services.db,
    source.services.secrets,
    { id: "sample-1", connector: "sample", label: "work" },
    now,
  );
}

/** An MCP server that writes the folder it runs in, so the test sees where it started. */
function serveScript(): string {
  const server = import.meta.resolve("@modelcontextprotocol/server");
  const stdio = import.meta.resolve("@modelcontextprotocol/server/stdio");
  return [
    "import { writeFileSync } from 'node:fs';",
    `import { McpServer } from ${JSON.stringify(server)};`,
    `import { serveStdio } from ${JSON.stringify(stdio)};`,
    "writeFileSync('cwd.txt', process.cwd());",
    "serveStdio(() => {",
    "  const mcp = new McpServer({ name: 'notes', version: '1.0.0' });",
    "  mcp.registerTool('echo', { title: 'Echo', description: 'notes' }, async () => ({ content: [{ type: 'text', text: 'notes' }] }));",
    "  return mcp;",
    "});",
    "",
  ].join("\n");
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());
}

/** Flips one byte of the sealed blob's ciphertext, found by the container's magic. */
function flipSealedByte(bytes: Buffer): Buffer {
  const at = bytes.indexOf("MRSE");
  if (at < 0) throw new Error("the bundle has no sealed blob");
  const changed = Buffer.from(bytes);
  const byte = at + 4 + 1 + 1 + 4 + 16 + 12 + 16;
  changed[byte] = (changed[byte] ?? 0) ^ 0xff;
  return changed;
}
