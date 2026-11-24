import { randomBytes } from "node:crypto";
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
import type { Move } from "@chaeyn/maru-protocol";
import { callMethod } from "../cli/client.js";
import {
  addConnection,
  addConnector,
  testConnection,
} from "../connectors/connectors.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import type { Services } from "../protocol/dispatch.js";
import type { CommandRunner } from "../secrets/command.js";
import { KEY_BYTES } from "../secrets/format.js";
import { CREDENTIAL_NAME } from "../secrets/names.js";
import { countData } from "./bundle.js";
import type { CarryTarget } from "./carry.js";
import { receiveBundle } from "./receive.js";
import {
  prepareArrival,
  probeTarget,
  type UnattendedSealing,
} from "./target.js";

const API_KEY = "test-api-key-0123456789abcdef";
const HELD =
  "This device holds a copy of the main device and waits for the hand-over.";
const SSH_REACH = { kind: "ssh", host: "test-box", port: 8787 } as const;
const running: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

interface Daemon {
  readonly daemon: RunningDaemon;
  readonly services: Services;
}

interface TargetSide {
  readonly home: string;
  readonly dataDir: string;
  /** The held daemon that receive started, once it has. */
  daemon: Daemon | null;
  /** Each bundle the target pulled, as bytes. */
  readonly bundles: Buffer[];
}

/** How a test bends the target's side of the carry. */
interface Bend {
  sealing?: UnattendedSealing;
  token?: (token: string) => string;
  move?: (move: string) => string;
  bundle?: (bytes: Buffer) => Buffer;
}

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
      "notes-1",
      new Date().toISOString(),
    );
    expect(tested.outcome).toBe("ok");
    const pluginDir = join(target.dataDir, "plugins", "notes");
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
    await other.daemon.close();
    running.splice(running.indexOf(other.daemon), 1);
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
  const pluginDir = join(source.services.dataDir, "plugins", "notes");
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "serve.mjs"), serveScript());
  const now = new Date().toISOString();
  addConnector(
    source.services.db,
    {
      id: "notes",
      title: "Notes",
      auth: "none",
      target: {
        transport: "stdio",
        command: process.execPath,
        args: ["serve.mjs"],
        cwd: "plugins/notes",
      },
    },
    now,
  );
  await addConnection(
    source.services.db,
    source.services.secrets,
    { id: "notes-1", connector: "notes", label: "work" },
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

function targetSide(): TargetSide {
  const { home, dataDir } = tempHome();
  return { home, dataDir, daemon: null, bundles: [] };
}

/** The source with a bot, a routine, a skill, an API-key account, a hook, and an ssh device for the target. */
async function sourceWithData(
  target: TargetSide,
  bend: Bend = {},
): Promise<
  Daemon & { readonly dataDirPath: string; readonly primary: string }
> {
  const { home, dataDir } = tempHome();
  const source = await serve(dataDir, home, () => localTarget(target, bend));
  const socket = source.daemon.socketPath;
  await callMethod(socket, "bot.create", { id: "bot-1", name: "Test" });
  await callMethod(socket, "routine.create", {
    id: "routine-1",
    bot: "bot-1",
    name: "Morning",
    prompt: "Check the inbox",
    schedule: { kind: "every", minutes: 30 },
    enabled: false,
  });
  await callMethod(socket, "hook.create", {
    id: "hook-1",
    bot: "bot-1",
    name: "Pull requests",
    kind: "github",
    prompt: "Review the pull request",
  });
  const skill = join(dataDir, "skills", "test-skill");
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    "---\nname: test-skill\ndescription: A test skill.\n---\nDo the test.\n",
  );
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  let primary = "";
  try {
    db.prepare(
      "INSERT INTO accounts (id, provider, kind, label, status, model_list_state) VALUES ('acct-key', 'anthropic', 'api-key', 'Test key', 'ok', 'fresh')",
    ).run();
    db.prepare(
      "INSERT INTO devices (id, name, kind, ssh_alias, paired_at) VALUES ('dev-ssh', 'test-box', 'ssh', 'test-box', ?)",
    ).run(new Date().toISOString());
    const row = db
      .prepare("SELECT id FROM devices WHERE kind = 'primary'")
      .get();
    primary = typeof row?.id === "string" ? row.id : "";
  } finally {
    db.close();
  }
  await source.services.secrets.put("acct-key", API_KEY);
  return { ...source, dataDirPath: dataDir, primary };
}

/** The target's side, run in this process instead of over ssh. */
function localTarget(target: TargetSide, bend: Bend): CarryTarget {
  const probe = {
    dataDir: target.dataDir,
    platform: "linux" as const,
    run: fakeHost(bend.sealing ?? "systemd"),
  };
  return {
    probe: () => probeTarget(probe),
    prepare: () => prepareArrival(probe),
    receive: async ({ move, port, path, token }) => {
      await receiveBundle({
        dataDir: target.dataDir,
        move: bend.move?.(move) ?? move,
        from: `http://127.0.0.1:${String(port)}${path}`,
        token: bend.token?.(token) ?? token,
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          const bytes = Buffer.from(await response.arrayBuffer());
          const served = response.ok ? (bend.bundle?.(bytes) ?? bytes) : bytes;
          target.bundles.push(served);
          return new Response(served, { status: response.status });
        },
        service: {
          stop: async () => {
            const held = target.daemon;
            if (held === null) return;
            target.daemon = null;
            running.splice(running.indexOf(held.daemon), 1);
            await held.daemon.close();
          },
          start: async () => {
            target.daemon = await serve(target.dataDir, target.home);
          },
        },
      });
    },
  };
}

/** tmux 3.4, and a systemd user manager when the target seals with systemd. */
function fakeHost(sealing: UnattendedSealing): CommandRunner {
  return (command) =>
    Promise.resolve({
      status: command === "tmux" || sealing === "systemd" ? 0 : 1,
      stdout: Buffer.from(command === "tmux" ? "tmux 3.4\n" : ""),
      stderr: Buffer.alloc(0),
    });
}

async function carry(
  source: Daemon,
  id: string,
  withoutSecrets = false,
): Promise<Move> {
  const started = await callMethod(source.daemon.socketPath, "primary.move", {
    id,
    target: "dev-ssh",
    reach: SSH_REACH,
    ...(withoutSecrets ? { withoutSecrets } : {}),
  });
  expect(started.move).toMatchObject({ id, phase: "locked" });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const { move } = await callMethod(
      source.daemon.socketPath,
      "primary.status",
      {},
    );
    if (move !== null && move.phase !== "locked") return move;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the carry did not end");
}

/** A daemon with its own systemd credential, so each home seals under its own key. */
async function serve(
  dataDir: string,
  home: string,
  carryTargets?: () => CarryTarget,
): Promise<Daemon> {
  const credentials = join(home, "credentials");
  mkdirSync(credentials, { recursive: true });
  const key = join(credentials, CREDENTIAL_NAME);
  if (!existsSync(key))
    writeFileSync(key, randomBytes(KEY_BYTES), { mode: 0o600 });
  let services: Services | undefined;
  const daemon = await startDaemon({
    dataDir,
    port: 0,
    home,
    platform: "linux",
    env: { CREDENTIALS_DIRECTORY: credentials },
    stderr: () => undefined,
    ...(carryTargets === undefined ? {} : { carryTargets }),
    ready: (ready) => {
      services = ready;
    },
  });
  running.push(daemon);
  if (services === undefined)
    throw new Error("the daemon did not report ready");
  return { daemon, services };
}

function countsOf(dataDir: string): ReturnType<typeof countData> {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    return countData(db, dataDir);
  } finally {
    db.close();
  }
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
