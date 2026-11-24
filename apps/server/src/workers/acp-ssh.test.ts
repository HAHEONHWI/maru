import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Message, Worker } from "@chaeyn/maru-protocol";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { systemPath } from "../test/system-path.test-util.js";
import { bootCopilotWorld, closeCopilotWorlds, until, type CopilotWorld } from "./copilot-world.test-util.js";

const LIVE = ["steer", "stop", "rerun"];

const DUMMY_SSH = `import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const fake = process.env.MARU_FAKE_DIR ?? "";
const marks = process.env.ACP_FAKE_MARK ?? "";
const remoteHome = join(dirname(fake), "remote-home");
const args = process.argv.slice(2);
appendFileSync(join(fake, "ssh-argv"), args.join("\\n") + "\\n---\\n");
const command = args.at(-1) ?? "";
const remoteEnv = {
  HOME: remoteHome,
  SHELL: join(remoteHome, "login-shell"),
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  MARU_FAKE_DIR: fake,
  ACP_FAKE_MARK: marks,
  ...(process.env.ACP_FAKE_STREAM === undefined ? {} : { ACP_FAKE_STREAM: process.env.ACP_FAKE_STREAM }),
};

if (command === "sh -s") {
  const child = spawn("sh", ["-s"], { stdio: ["pipe", "inherit", "inherit"], env: remoteEnv });
  child.stdin.on("error", () => undefined);
  process.stdin.pipe(child.stdin);
  child.on("exit", (code) => process.exit(code ?? 1));
} else if (command.startsWith("kill ")) {
  appendFileSync(join(fake, "ssh-kill"), command + "\\n");
  const result = spawnSync("sh", ["-c", command], { env: remoteEnv });
  process.exit(result.status ?? 1);
} else {
  const child = spawn("sh", ["-c", command], { env: remoteEnv, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => undefined);
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  if (existsSync(join(fake, "ssh-drop"))) {
    const timer = setInterval(() => {
      if (!existsSync(join(marks, "prompts"))) return;
      clearInterval(timer);
      let pid = "";
      try {
        pid = readFileSync(join(marks, "pid"), "utf8").trim();
      } catch {
        pid = "";
      }
      process.stderr.write("Connection reset by peer\\n");
      const group = Number(pid);
      if (Number.isInteger(group) && group > 1) {
        try {
          process.kill(-group, "SIGKILL");
        } catch {
          // The agent is already gone.
        }
      }
      try {
        child.kill("SIGKILL");
      } catch {
        // The shell is already gone.
      }
      process.exit(255);
    }, 30);
    timer.unref();
  }
  process.on("SIGTERM", () => {
    try {
      child.kill("SIGTERM");
    } catch {
      process.exit(143);
    }
  });
  child.on("exit", (code) => {
    process.exit(code ?? 1);
  });
}
`;

afterEach(async () => {
  await closeCopilotWorlds();
});

function shQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function installSsh(world: CopilotWorld, grok: boolean): void {
  const home = join(world.box, "remote-home");
  const loginBin = join(home, "login-bin");
  const nodeBin = join(home, ".nvm/versions/node/v24.0.0/bin");
  mkdirSync(loginBin, { recursive: true });
  mkdirSync(nodeBin, { recursive: true });
  writeFileSync(
    join(home, "login-shell"),
    `#!/bin/sh
echo welcome
printf 'MARU_PATH:%s\\n' "${systemPath()}:$HOME/login-bin"
exit 0
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(nodeBin, "node"),
    `#!/bin/sh
exec ${shQuote(process.execPath)} "$@"
`,
    { mode: 0o755 },
  );
  if (grok) {
    const agent = join(world.fakeDir, "fake-acp-agent.mjs");
    writeFileSync(
      join(loginBin, "grok"),
      `#!/bin/sh
echo "$0" > "$MARU_FAKE_DIR/grok-path"
command -v node > "$MARU_FAKE_DIR/node-path"
echo "$@" >> "$MARU_FAKE_DIR/argv"
if [ "$1" = "agent" ] && [ "$2" = "stdio" ]; then
  exec node ${shQuote(agent)}
fi
echo unexpected >&2
exit 2
`,
      { mode: 0o755 },
    );
  }
  const bin = (world.runEnv["PATH"] ?? "").split(":")[0] ?? "";
  const script = join(world.fakeDir, "ssh.mjs");
  writeFileSync(script, DUMMY_SSH);
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(script)} "$@"\n`, { mode: 0o755 });
  chmodSync(script, 0o755);
  world.services.db
    .prepare("INSERT INTO devices (id, name, kind, ssh_alias, paired_at) VALUES (?, ?, 'ssh', ?, ?)")
    .run("dev-ssh", "test-box", "test-box", "2026-01-02T03:04:05.000Z");
}

async function read(world: CopilotWorld, id: string): Promise<Worker> {
  const { workers } = await callMethod(world.daemon.socketPath, "worker.list", { bot: "bot-1" });
  const worker = workers.find((item) => item.id === id);
  if (worker === undefined) throw new Error(`no worker ${id}`);
  return worker;
}

function settled(world: CopilotWorld, id: string, done: (worker: Worker) => boolean, what: string): Promise<Worker> {
  return until(() => read(world, id), done, what);
}

async function transcript(world: CopilotWorld, id: string): Promise<readonly Message[]> {
  const worker = await read(world, id);
  if (worker.transcript === null) return [];
  return (await callMethod(world.daemon.socketPath, "conversation.read", { conversation: worker.transcript })).messages;
}

async function page(world: CopilotWorld, id: string) {
  const worker = await read(world, id);
  if (worker.transcript === null) return { messages: [] as Message[], turns: [] };
  return callMethod(world.daemon.socketPath, "conversation.read", { conversation: worker.transcript });
}

function mark(world: CopilotWorld, name: string): string | null {
  const path = join(world.marks, name);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

describe("ACP Workers on an ssh device", () => {
  it("runs grok over ssh, stores the transcript, and steers, stops, and reruns", async () => {
    const world = await bootCopilotWorld(false, "hang", "grok");
    installSsh(world, true);
    const result = await run(
      [
        "worker",
        "start",
        "--bot",
        "bot-1",
        "--title",
        "Grok on ssh",
        "--kind",
        "local-agent",
        "--prompt",
        "TOOL please",
        "--engine",
        "grok",
        "--folder",
        world.work,
        "--device",
        "test-box",
        "--id",
        "wrk-ssh",
      ],
      world.cli,
    );
    expect(result.exitCode).toBe(0);
    const started = await read(world, "wrk-ssh");
    expect(started).toMatchObject({ engine: "grok", device: "dev-ssh", folder: world.work, tmux: null, capabilities: LIVE });
    expect(readFileSync(join(world.fakeDir, "ssh-argv"), "utf8")).toContain("BatchMode=yes");
    expect(readFileSync(join(world.fakeDir, "grok-path"), "utf8")).toContain("login-bin");
    expect(readFileSync(join(world.fakeDir, "node-path"), "utf8")).toContain(".nvm/versions/node");
    expect(mark(world, "cwd")).toBe(world.work);

    const done = await settled(world, "wrk-ssh", (worker) => worker.status === "done", "the first turn to end");
    const rows = await until(() => transcript(world, "wrk-ssh"), (messages) => messages.length === 4, "the transcript rows");
    expect(rows.map((message) => message.kind)).toEqual(["user", "assistant", "step", "assistant"]);
    expect(rows[0]).toMatchObject({ kind: "user", text: "TOOL please" });
    expect(rows[3]).toMatchObject({ kind: "assistant", text: "done" });
    expect(done.capabilities).toEqual(LIVE);

    await callMethod(world.daemon.socketPath, "worker.steer", { id: "wrk-ssh", key: "k-steer-1", text: "SLOW" });
    expect((await read(world, "wrk-ssh")).status).toBe("running");
    await until(() => mark(world, "prompts"), (value) => value === "2", "the steer to reach the agent");

    const pid = mark(world, "pid") ?? "";
    await callMethod(world.daemon.socketPath, "worker.stop", { id: "wrk-ssh", key: "k-stop-1" });
    const cancelled = await settled(world, "wrk-ssh", (worker) => worker.status === "cancelled", "the stop");
    expect(cancelled.capabilities).toEqual(["rerun"]);
    await until(
      () => ({
        kill: existsSync(join(world.fakeDir, "ssh-kill")) ? readFileSync(join(world.fakeDir, "ssh-kill"), "utf8") : "",
        gone: spawnSync("kill", ["-0", pid]).status !== 0,
      }),
      (state) => state.kill.includes(`kill -TERM -${pid}`) && state.gone,
      "the remote agent to exit",
    );

    const rerun = await callMethod(world.daemon.socketPath, "worker.rerun", { id: "wrk-ssh", key: "k-rerun-1" });
    expect(rerun).toMatchObject({ status: "running", device: "dev-ssh", capabilities: LIVE });
    expect((await settled(world, "wrk-ssh", (worker) => worker.status === "done", "the rerun to end")).capabilities).toEqual(LIVE);
  }, 60_000);

  it("ends the Worker failed when the ssh connection drops", async () => {
    const world = await bootCopilotWorld(false, "hang", "grok");
    installSsh(world, true);
    writeFileSync(join(world.fakeDir, "ssh-drop"), "");
    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-drop",
      title: "Dropped",
      kind: "local-agent",
      prompt: "SLOW",
      bot: "bot-1",
      engine: "grok",
      folder: world.work,
      device: "dev-ssh",
    });
    const failed = await settled(world, "wrk-drop", (worker) => worker.status === "failed", "the dropped connection");
    expect(failed.progress).toBe("ssh to test-box failed: Connection reset by peer.");
  }, 30_000);

  it("reports a CLI the ssh device does not have", async () => {
    const world = await bootCopilotWorld(false, "hang", "grok");
    installSsh(world, false);
    const absent = await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-absent",
      title: "Absent",
      kind: "local-agent",
      prompt: "hello",
      bot: "bot-1",
      engine: "grok",
      folder: world.work,
      device: "dev-ssh",
    });
    expect(absent).toMatchObject({ status: "failed", progress: "Grok Build is not installed on the device test-box" });
  }, 30_000);

  it("streams the reply before it ends and stores one assistant row", async () => {
    const world = await bootCopilotWorld(false, "hang", "grok", { ACP_FAKE_STREAM: "20" });
    installSsh(world, true);
    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-stream",
      title: "Stream",
      kind: "local-agent",
      prompt: "say hello",
      bot: "bot-1",
      engine: "grok",
      folder: world.work,
      device: "dev-ssh",
    });
    const live = await until(
      async () => {
        const read = await page(world, "wrk-stream");
        const assistants = read.messages.filter((message) => message.kind === "assistant");
        const partial = read.turns.find((turn) => turn.state === "running")?.partial?.text ?? "";
        const deltaCount = world.frames.filter((frame) => frame.event === "message.delta").length;
        return { assistants: assistants.length, partial, deltaCount };
      },
      (state) => state.deltaCount > 0 && state.assistants === 0 && state.partial.length > 0,
      "a live delta and the text so far",
    );
    const done = await until(
      () => page(world, "wrk-stream"),
      (read) =>
        read.messages.some(
          (message) => message.kind === "assistant" && message.text.includes("c19") && message.text.includes("done"),
        ),
      "the stored assistant row",
    );
    const texts = done.messages.flatMap((message) => (message.kind === "assistant" ? [message.text] : []));
    expect(texts).toHaveLength(1);
    expect(texts[0]?.startsWith(live.partial)).toBe(true);
    expect(texts[0]).toContain("c0 ");
    const row = world.services.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'message.delta'").get();
    expect(Number(row && typeof row === "object" ? row["n"] : 0)).toBe(0);
  }, 60_000);
});
