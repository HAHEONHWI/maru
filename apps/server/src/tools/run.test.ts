import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createBot, listBots } from "../bots/bots.js";
import { insertMessage } from "../conversations/messages.js";
import { migrate, openDatabase } from "../db/database.js";
import { text } from "../db/rows.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { executeTool, interruptRunningTurns, setToolRunner, unavailableTool, type StoredToolCall } from "../loop/engine.js";
import { botFolder } from "../permissions/paths.js";
import { SECRETS_FILENAME } from "../secrets/store.js";
import { runTool, type ToolEnvironment } from "./run.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];
const running: RunningDaemon[] = [];
const livePids: number[] = [];

afterEach(async () => {
  for (const pid of livePids.splice(0)) killPid(pid);
  setToolRunner(unavailableTool);
  for (const db of dbs.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempDirs();
  removeTempHomes();
});

describe("runTool", () => {
  it("denies writes and shells in read-only before they touch the file", async () => {
    const fixture = openFixture("read-only");
    const wrote = await callTool(fixture, "write", { path: "note.txt", content: "no" });
    expect(wrote).toMatchObject({ status: "denied", summary: "Not allowed", text: "This call is not allowed." });
    expect(existsSync(join(fixture.folder, "note.txt"))).toBe(false);

    const shell = await callTool(fixture, "shell", { command: "touch ran" });
    expect(shell).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("allows a guarded write and edit inside the bot folder and denies one outside, including a symlink", async () => {
    const fixture = openFixture("guarded");
    const wrote = await callTool(fixture, "write", { path: "note.txt", content: "hello" });
    expect(wrote).toMatchObject({ status: "done", summary: "Wrote note.txt" });
    expect(readFileSync(join(fixture.folder, "note.txt"), "utf8")).toBe("hello");
    expect(statMode(fixture.folder)).toBe(0o700);

    const edited = await callTool(fixture, "edit", { path: "note.txt", old: "hello", new: "world" });
    expect(edited.status).toBe("done");
    expect(readFileSync(join(fixture.folder, "note.txt"), "utf8")).toBe("world");

    const outside = join(fixture.dataDir, "outside.txt");
    const denied = await callTool(fixture, "write", { path: outside, content: "no" });
    expect(denied).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(existsSync(outside)).toBe(false);

    const outsideDir = join(fixture.dataDir, "out");
    mkdirSync(outsideDir);
    symlinkSync(outsideDir, join(fixture.folder, "link"));
    const through = await callTool(fixture, "write", { path: "link/pwned.txt", content: "pwn" });
    expect(through).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(existsSync(join(outsideDir, "pwned.txt"))).toBe(false);

    const keep = join(outsideDir, "keep.txt");
    writeFileSync(keep, "original");
    symlinkSync(keep, join(fixture.folder, "keep-link"));
    const editedLink = await callTool(fixture, "edit", { path: "keep-link", old: "original", new: "pwned" });
    expect(editedLink).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(readFileSync(keep, "utf8")).toBe("original");
  });

  it("runs an allowlisted shell and does not run one that is not listed", async () => {
    const allowed = openFixture("guarded", ["touch"]);
    const ran = await callTool(allowed, "shell", { command: "touch ran" });
    expect(ran.status).toBe("done");
    expect(existsSync(join(allowed.folder, "ran"))).toBe(true);

    const blocked = openFixture("guarded", ["echo"]);
    const skipped = await callTool(blocked, "shell", { command: "touch ran" });
    expect(skipped).toMatchObject({
      status: "denied",
      summary: "Needs approval",
      text: "This call needs approval before it can run.",
    });
    expect(existsSync(join(blocked.folder, "ran"))).toBe(false);
  });

  it("does not run npm publish in guarded even when it is on the allowlist", async () => {
    const fixture = openFixture("guarded", ["./npm publish"]);
    mkdirSync(fixture.folder, { recursive: true });
    writeFileSync(join(fixture.folder, "npm"), "#!/bin/sh\ntouch ran\n");
    chmodSync(join(fixture.folder, "npm"), 0o755);
    const outcome = await callTool(fixture, "shell", { command: "./npm publish" });
    expect(outcome).toMatchObject({ status: "denied", summary: "Needs approval" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("allows a plain maru command and does not run a substitution beside it", async () => {
    const fixture = openFixture("read-only");
    mkdirSync(fixture.folder, { recursive: true });
    const plain = await callTool(fixture, "shell", { command: "maru send hi" });
    expect(plain.status).not.toBe("denied");
    const filtered = await callTool(fixture, "shell", { command: "maru worker start --help 2>&1 | head -40" });
    expect(filtered.status).not.toBe("denied");
    writeFileSync(join(fixture.folder, "notes.md"), "one\ntwo\n");
    const read = await callTool(fixture, "shell", { command: "ls . 2>&1; cat notes.md | head -1" });
    expect(read).toMatchObject({ status: "done" });
    expect(read.text).toContain("one");
    const sealed = await callTool(fixture, "shell", { command: "cd ../.. && cat secrets.enc" });
    expect(sealed).toMatchObject({ status: "denied", summary: "Not allowed" });
    const written = await callTool(fixture, "shell", { command: "maru worker ls > ran" });
    expect(written).toMatchObject({ status: "denied", summary: "Not allowed" });
    const lookalike = await callTool(fixture, "shell", { command: "./maru send hi" });
    expect(lookalike).toMatchObject({ status: "denied", summary: "Not allowed" });
    const substituted = await callTool(fixture, "shell", { command: "maru send $(touch ran)" });
    expect(substituted).toMatchObject({ status: "denied", summary: "Not allowed" });
    const backticks = await callTool(fixture, "shell", { command: "maru send `touch ran`" });
    expect(backticks).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("does not run a second command after an allowlisted one", async () => {
    const fixture = openFixture("guarded", ["true"]);
    mkdirSync(fixture.folder, { recursive: true });
    const piped = await callTool(fixture, "shell", { command: "true | touch ran" });
    expect(piped).toMatchObject({ status: "denied", summary: "Needs approval" });
    const redirected = await callTool(fixture, "shell", { command: "true > ran" });
    expect(redirected).toMatchObject({ status: "denied", summary: "Needs approval" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("runs true and false in full access", async () => {
    const fixture = openFixture("full");
    const ok = await callTool(fixture, "shell", { command: "true" });
    expect(ok.status).toBe("done");
    const failed = await callTool(fixture, "shell", { command: "false" });
    expect(failed.status).toBe("failed");
    expect(failed.text).toContain("Exit code 1");
  });

  it("does not run a command that contains maru-mail-send", async () => {
    const fixture = openFixture("full");
    const outcome = await callTool(fixture, "shell", { command: "maru-mail-send; touch ran" });
    expect(outcome).toMatchObject({ status: "denied", summary: "Needs approval" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("does not run gog send when a later segment contains no-send", async () => {
    const fixture = openFixture("full");
    mkdirSync(fixture.folder, { recursive: true });
    const outcome = await callTool(fixture, "shell", { command: "gog gmail send; touch ran; echo no-send" });
    expect(outcome).toMatchObject({ status: "denied", summary: "Needs approval" });
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("does not run a stored step again", async () => {
    const fixture = openFixture("full");
    mkdirSync(fixture.folder, { recursive: true });
    const file = join(fixture.folder, "note.txt");
    writeFileSync(file, "kept");
    const stored = insertStep(fixture, "write", { path: "note.txt", content: "changed" }, "already");
    const outcome = await runTool(env(fixture), toolCall(fixture, stored, "write", { path: "note.txt", content: "changed" }));
    expect(outcome.text).toBe("already");
    expect(readFileSync(file, "utf8")).toBe("kept");
  });

  it("does not run a step that startup already interrupted", async () => {
    const fixture = openFixture("full");
    const file = join(fixture.folder, "note.txt");
    const stored = insertStep(fixture, "write", { path: "note.txt", content: "created" });
    let entered = false;
    setToolRunner(() => {
      entered = true;
      return Promise.resolve({ status: "done", summary: "ran", text: "ran" });
    });
    expect(interruptRunningTurns(fixture.db, NOW)).toBe(1);
    expect(entered).toBe(false);
    expect(existsSync(file)).toBe(false);
    const row = fixture.db.prepare("SELECT data FROM messages WHERE id = ?").get(stored.messageId);
    if (row === undefined) throw new Error("missing step");
    const data = JSON.parse(text(row, "data")) as unknown;
    if (typeof data !== "object" || data === null) throw new Error("step data is not an object");
    const record = data as Record<string, unknown>;
    expect(typeof record["result"]).toBe("string");

    const outcome = await runTool(env(fixture), toolCall(fixture, stored, "write", { path: "note.txt", content: "created" }));
    expect(existsSync(file)).toBe(false);
    expect(outcome.text).toBe("interrupted");
  });

  it("stops sleep 30 when the signal aborts and does not leave it running", async () => {
    const fixture = openFixture("full");
    const before = new Set(commandPids("sleep 30"));
    const controller = new AbortController();
    const stored = insertStep(fixture, "shell", { command: "sleep 30" });
    const pending = runTool(env(fixture), {
      ...toolCall(fixture, stored, "shell", { command: "sleep 30" }),
      signal: controller.signal,
    });
    await waitFor(() => commandPids("sleep 30").some((pid) => !before.has(pid)), "sleep 30 did not start");
    const born = commandPids("sleep 30").filter((pid) => !before.has(pid));
    livePids.push(...born);
    controller.abort();
    const outcome = await pending;
    expect(outcome).toMatchObject({ status: "failed", summary: "Stopped.", text: "Stopped." });
    const leftover = commandPids("sleep 30").filter((pid) => !before.has(pid));
    livePids.push(...leftover);
    await waitFor(
      () => born.every((pid) => !alive(pid)) && leftover.every((pid) => !alive(pid)),
      "sleep 30 was still running",
    );
  }, 120_000);

  it("denies secrets.enc in full access, including through a symlink and a shell", async () => {
    const fixture = openFixture("full");
    const marker = "purple-lantern-42";
    const secrets = join(fixture.dataDir, SECRETS_FILENAME);
    writeFileSync(secrets, marker);
    const read = await callTool(fixture, "read", { path: secrets });
    expect(read).toMatchObject({ status: "denied", summary: "Not allowed" });
    expect(read.text).not.toContain(marker);

    mkdirSync(fixture.folder, { recursive: true });
    symlinkSync(secrets, join(fixture.folder, "alias"));
    const viaLink = await callTool(fixture, "read", { path: "alias" });
    expect(viaLink.text).not.toContain(marker);
    expect(readFileSync(secrets, "utf8")).toBe(marker);

    const wrote = await callTool(fixture, "write", { path: secrets, content: "overwrite" });
    expect(wrote.status).toBe("denied");
    expect(readFileSync(secrets, "utf8")).toBe(marker);

    const shelled = await callTool(fixture, "shell", { command: `cat ${secrets}; touch ran` });
    expect(shelled.status).toBe("denied");
    expect(shelled.text).not.toContain(marker);
    expect(existsSync(join(fixture.folder, "ran"))).toBe(false);
  });

  it("reads a line window, lists a directory, and refuses a NUL file", async () => {
    const fixture = openFixture("read-only");
    mkdirSync(fixture.folder, { recursive: true });
    writeFileSync(join(fixture.folder, "note.txt"), "one\ntwo\nthree\n");
    const page = await callTool(fixture, "read", { path: "note.txt", offset: 1, limit: 1 });
    expect(page).toMatchObject({ status: "done", text: "two" });

    writeFileSync(join(fixture.folder, "other.txt"), "x");
    const listed = await callTool(fixture, "read", { path: "." });
    expect(listed.status).toBe("done");
    expect(listed.text.split("\n").sort()).toEqual(["note.txt", "other.txt"]);

    const missing = await callTool(fixture, "read", { path: "missing.txt" });
    expect(missing).toMatchObject({ status: "failed", text: "No such file" });

    writeFileSync(join(fixture.folder, "binary.txt"), Buffer.from("hello\0visible-nul-tail"));
    const binary = await callTool(fixture, "read", { path: "binary.txt" });
    expect(binary).toMatchObject({ status: "failed", text: "Not a text file" });
    expect(binary.text).not.toContain("visible-nul-tail");
  });

  it("edits one match and refuses zero or many", async () => {
    const fixture = openFixture("guarded");
    mkdirSync(fixture.folder, { recursive: true });
    const file = join(fixture.folder, "note.txt");
    writeFileSync(file, "alpha beta alpha");
    const once = await callTool(fixture, "edit", { path: "note.txt", old: "beta", new: "gamma" });
    expect(once.status).toBe("done");
    expect(readFileSync(file, "utf8")).toBe("alpha gamma alpha");

    const many = await callTool(fixture, "edit", { path: "note.txt", old: "alpha", new: "x" });
    expect(many).toMatchObject({ status: "failed", text: "More than one match" });
    expect(readFileSync(file, "utf8")).toBe("alpha gamma alpha");

    const none = await callTool(fixture, "edit", { path: "note.txt", old: "missing", new: "x" });
    expect(none).toMatchObject({ status: "failed", text: "No match" });

    const empty = await callTool(fixture, "edit", { path: "note.txt", old: "", new: "x" });
    expect(empty).toMatchObject({ status: "failed", text: "The old text is empty." });
    expect(readFileSync(file, "utf8")).toBe("alpha gamma alpha");
  });

  it("searches a literal string and skips node_modules, .git, secrets, and symlinks", async () => {
    const fixture = openFixture("read-only");
    mkdirSync(join(fixture.folder, "node_modules"), { recursive: true });
    mkdirSync(join(fixture.folder, ".git"));
    writeFileSync(join(fixture.folder, "note.txt"), "axb\na.b\n");
    writeFileSync(join(fixture.folder, "binary.txt"), Buffer.from("a.b\0hidden-nul"));
    writeFileSync(join(fixture.folder, "node_modules", "hidden.txt"), "a.b hidden\n");
    writeFileSync(join(fixture.folder, ".git", "config"), "a.b git\n");
    writeFileSync(join(fixture.folder, SECRETS_FILENAME), "a.b secret-file\n");
    const outside = join(fixture.dataDir, "outside.txt");
    writeFileSync(outside, "a.b out\n");
    symlinkSync(outside, join(fixture.folder, "alias"));

    writeFileSync(join(fixture.folder, "..note.txt"), "dotdot\n");
    const named = await callTool(fixture, "search", { query: "dotdot" });
    expect(named).toMatchObject({ status: "done", text: "..note.txt:1: dotdot" });

    const found = await callTool(fixture, "search", { query: "a.b" });
    expect(found).toMatchObject({ status: "done", text: "note.txt:2: a.b" });
    expect(found.text).not.toContain("hidden");
    expect(found.text).not.toContain("secret-file");
    expect(found.text).not.toContain("out");

    const none = await callTool(fixture, "search", { query: "zzzz" });
    expect(none).toMatchObject({ status: "done", text: "No matches" });
  });

  it("redacts a secret line when it reads a file", async () => {
    const fixture = openFixture("read-only");
    mkdirSync(fixture.folder, { recursive: true });
    writeFileSync(join(fixture.folder, "note.txt"), "hello\ntoken=abcsecretvalue\nbye\n");
    const read = await callTool(fixture, "read", { path: "note.txt" });
    expect(read).toMatchObject({ status: "done", text: "hello\n[redacted]\nbye" });
    expect(read.summary).not.toContain("abcsecretvalue");
    expect(read.text).not.toContain("abcsecretvalue");
  });

  it("caps a directory listing at 200 names and a search at 50 matches", async () => {
    const fixture = openFixture("read-only");
    mkdirSync(fixture.folder, { recursive: true });
    for (let index = 0; index < 201; index += 1) {
      writeFileSync(join(fixture.folder, `f${String(index).padStart(3, "0")}.txt`), "hit\n");
    }
    const listed = await callTool(fixture, "read", { path: "." });
    expect(listed.status).toBe("done");
    expect(listed.text.split("\n")).toHaveLength(200);

    const found = await callTool(fixture, "search", { query: "hit" });
    expect(found.status).toBe("done");
    expect(found.text.split("\n")).toHaveLength(50);
    expect(found.text).not.toContain("f050.txt");
  });

  it("ignores review and settingsChange planted in the arguments", async () => {
    const workspace = openFixture("workspace");
    const planted = await callTool(workspace, "shell", { command: "touch ran", review: "cleared" });
    expect(planted).toMatchObject({ status: "denied", summary: "Needs approval" });
    expect(existsSync(join(workspace.folder, "ran"))).toBe(false);

    const full = openFixture("full");
    const wrote = await callTool(full, "write", { path: "note.txt", content: "yes", settingsChange: true });
    expect(wrote.status).toBe("done");
    expect(readFileSync(join(full.folder, "note.txt"), "utf8")).toBe("yes");
  });

  it("uses the daemon runner and restores the unavailable runner on close", async () => {
    const { home, dataDir } = tempHome();
    const daemon = await startDaemon({ dataDir, home, port: 0, platform: "linux", stderr: () => undefined });
    running.push(daemon);
    const missing = await executeTool(bareCall("missing"));
    expect(missing).toMatchObject({ status: "failed", text: "The step is not stored." });
    expect(missing.text).not.toContain("tools are not available yet");
    await daemon.close();
    running.pop();
    const after = await executeTool(bareCall("missing-2"));
    expect(after.text).toBe("tools are not available yet");
  });
});

interface Fixture {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly conversationId: string;
  readonly folder: string;
}

interface StepRef {
  readonly messageId: string;
  readonly turnId: string;
}

function openFixture(mode: "read-only" | "guarded" | "workspace" | "full", allowlist: readonly string[] = []): Fixture {
  const database = tempDatabaseFile();
  const db = openDatabase(database);
  dbs.push(db);
  migrate(db);
  createBot(db, { id: "bot-1", name: "Bot", allowlist: [...allowlist] }, NOW);
  db.prepare("UPDATE bots SET permission_mode = ? WHERE id = ?").run(mode, "bot-1");
  const conversation = listBots(db).conversations[0];
  if (conversation === undefined) throw new Error("no conversation");
  return { db, dataDir: dirname(database), conversationId: conversation.id, folder: botFolder(dirname(database), "bot-1") };
}

function env(fixture: Fixture): ToolEnvironment {
  return { db: fixture.db, dataDir: fixture.dataDir };
}

function insertStep(fixture: Fixture, name: string, args: unknown, result?: string): StepRef {
  const turnId = randomUUID();
  const messageId = randomUUID();
  fixture.db
    .prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts)
       VALUES (?, ?, 'user', 'running', ?, '[]')`,
    )
    .run(turnId, fixture.conversationId, NOW);
  const data: Record<string, unknown> = {
    tool: name,
    status: result === undefined ? "running" : "done",
    summary: result === undefined ? "" : "stored",
    narration: null,
    callId: "call-1",
    arguments: JSON.stringify(args),
    batch: "batch-1",
  };
  if (result !== undefined) data["result"] = result;
  insertMessage(fixture.db, {
    id: messageId,
    conversationId: fixture.conversationId,
    kind: "step",
    authorBotId: "bot-1",
    turnId,
    text: "",
    data,
    createdAt: NOW,
    unread: false,
  });
  return { messageId, turnId };
}

function toolCall(fixture: Fixture, step: StepRef, name: string, args: unknown): StoredToolCall {
  return {
    id: "call-1",
    name,
    arguments: JSON.stringify(args),
    botId: "bot-1",
    conversationId: fixture.conversationId,
    turnId: step.turnId,
    messageId: step.messageId,
    signal: new AbortController().signal,
  };
}

function callTool(fixture: Fixture, name: string, args: unknown): Promise<Awaited<ReturnType<typeof runTool>>> {
  const step = insertStep(fixture, name, args);
  return runTool(env(fixture), toolCall(fixture, step, name, args));
}

function bareCall(messageId: string): StoredToolCall {
  return {
    id: "call-1",
    name: "read",
    arguments: JSON.stringify({ path: "note.txt" }),
    botId: "bot-1",
    conversationId: "missing-conversation",
    turnId: "missing-turn",
    messageId,
    signal: new AbortController().signal,
  };
}

function statMode(path: string): number {
  return statSync(path).mode & 0o777;
}

function commandPids(needle: string): number[] {
  if (existsSync(`/proc/${String(process.pid)}/task/${String(process.pid)}/children`)) {
    return procDescendants(process.pid).filter((pid) => procArgs(pid).includes(needle));
  }
  const output = execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const parent = new Map<number, number>();
  const matched: { pid: number; ppid: number }[] = [];
  for (const line of output.split("\n")) {
    const parts = line.trim().split(/\s+/);
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    parent.set(pid, Number.isInteger(ppid) ? ppid : 0);
    if (line.includes(needle)) matched.push({ pid, ppid: parent.get(pid) ?? 0 });
  }
  const own = (pid: number): boolean => {
    let current = pid;
    for (let steps = 0; steps < 64; steps += 1) {
      if (current === process.pid) return true;
      const next = parent.get(current);
      if (next === undefined || next <= 0) return false;
      current = next;
    }
    return false;
  };
  return matched.filter((item) => item.pid !== process.pid && own(item.pid)).map((item) => item.pid);
}

function procDescendants(root: number): number[] {
  const found: number[] = [];
  const queue = [root];
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    for (const child of procChildren(pid)) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

function procChildren(pid: number): number[] {
  try {
    const tasks = readdirSync(`/proc/${String(pid)}/task`);
    return tasks.flatMap((task) =>
      readFileSync(`/proc/${String(pid)}/task/${task}/children`, "utf8")
        .split(/\s+/)
        .filter((entry) => entry !== "")
        .map(Number),
    );
  } catch {
    return [];
  }
}

function procArgs(pid: number): string {
  try {
    return readFileSync(`/proc/${String(pid)}/cmdline`, "utf8").split("\0").join(" ");
  } catch {
    return "";
  }
}

function alive(pid: number): boolean {
  try {
    readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    return true;
  } catch {
    return false;
  }
}

function killPid(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // not a process-group leader
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already exited
  }
}

async function waitFor(ready: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}
