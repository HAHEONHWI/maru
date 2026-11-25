import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { callDesktop } from "./call.js";
import { listDesktops, removeDesktop, stopDesktop, stopIdleDesktops } from "./lifecycle.js";
import { startMacDesktop } from "./mac-lifecycle.js";
import { writeAside } from "./mac-setting.js";
import type { CommandResult, CommandRunner } from "./runner.js";
import { readSessions, type DesktopContext } from "./session.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const directories: string[] = [];
const databases: DatabaseSync[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const db of databases.splice(0)) db.close();
  removeTempDirs();
});

describe("mac computer use", () => {
  it("starts a host session and does not call Docker to stop it", async () => {
    const clock = { t: Date.parse("2026-01-02T00:00:00.000Z") };
    const { ctx, calls } = context({ clock });
    const started = await startMacDesktop(ctx, { bot: "bot-1", idleMinutes: 30 });
    expect(started.state).toBe("running");
    expect(started.viewPort).toBe(0);
    expect(started.container.startsWith("mac-desktop-")).toBe(true);
    expect((await readSessions(ctx.dataDir))[0]?.backend).toBe("mac");
    expect(calls).toEqual([]);
    clock.t += 31 * 60_000;
    expect(await stopIdleDesktops(ctx)).toBe(1);
    expect(calls.some((call) => call.command === "docker")).toBe(false);
    await startMacDesktop(ctx, { bot: "bot-1" });
    const stopped = await stopDesktop(ctx, "bot-1");
    expect(stopped.state).toBe("stopped");
    await startMacDesktop(ctx, { bot: "bot-1" });
    await removeDesktop(ctx, "bot-1");
    expect((await listDesktops(ctx)).sessions).toEqual([]);
    expect(calls.some((call) => call.command === "docker")).toBe(false);
  });

  it("drives Finder through agent-desktop and keeps Hangul off argv", async () => {
    const { ctx, calls } = context();
    await startMacDesktop(ctx, { bot: "bot-1" });
    const shot = await callDesktop(ctx, { kind: "local" }, { bot: "bot-1", name: "snapshot", arguments: { app: "Finder" } });
    expect(shot.ok).toBe(true);
    expect(shot.text).toBe("Finder row");
    expect(shot.text).not.toContain("secret-phrase");
    expect(shot.viewPath).toBeNull();
    const typed = await callDesktop(ctx, { kind: "local" }, {
      bot: "bot-1",
      name: "act",
      arguments: { action: "type", ref: "e3", text: "한글" },
    });
    expect(typed.ok).toBe(true);
    const typeCall = calls.find((call) => call.args.includes("--stdin"));
    expect(typeCall?.stdin).toBe("한글");
    expect(typeCall?.args.join(" ")).not.toContain("한글");
    const snapshot = calls.find((call) => call.args[0] === "snapshot");
    expect(snapshot?.args).toEqual(["snapshot", "-i", "--app", "Finder"]);
  });

  it("refuses a mismatched release before the action", async () => {
    const { ctx, calls } = context({ version: "9.9.9" });
    await startMacDesktop(ctx, { bot: "bot-1" });
    const shot = await callDesktop(ctx, { kind: "local" }, { bot: "bot-1", name: "snapshot", arguments: { app: "Finder" } });
    expect(shot.ok).toBe(false);
    expect(shot.text).toContain("npm install -g agent-desktop@1.3.1");
    expect(calls.some((call) => call.args.includes("snapshot"))).toBe(false);
  });

  it("refuses shell and file copy without spawning", async () => {
    const { ctx, calls } = context();
    await startMacDesktop(ctx, { bot: "bot-1" });
    const shell = await callDesktop(ctx, { kind: "local" }, { bot: "bot-1", name: "shell", arguments: { command: "ls" } });
    const copied = await callDesktop(ctx, { kind: "local" }, { bot: "bot-1", name: "file_put", arguments: { hostPath: "a", containerPath: "b" } });
    expect(shell.ok).toBe(false);
    expect(shell.text).toContain("not on this Mac");
    expect(copied.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("stops a bot before pay and stores a screenshot without its bytes", async () => {
    const { ctx, calls } = context();
    const db = openDatabase(tempDatabaseFile());
    databases.push(db);
    migrate(db);
    const withDb: DesktopContext = { ...ctx, db };
    await startMacDesktop(withDb, { bot: "bot-1" });
    await expect(
      callDesktop(
        withDb,
        { kind: "bot", botId: "bot-1", conversationId: "conv-1", turnId: "turn-1", orchestrator: false },
        { bot: "bot-1", name: "type", arguments: { text: "please pay" } },
      ),
    ).rejects.toMatchObject({ code: "confirmation_required" });
    expect(calls).toEqual([]);
    const shot = await callDesktop(withDb, { kind: "local" }, { bot: "bot-1", name: "screenshot" });
    expect(shot.text).toContain("scale 2");
    expect(shot.text).not.toContain(PNG);
    expect(shot.media).toMatch(/^[0-9a-f]{64}$/);
  });

  it("runs a browser task through Aside incognito when the setting is on", async () => {
    const { ctx, calls } = context();
    await startMacDesktop(ctx, { bot: "bot-1" });
    await writeAside(ctx.dataDir, true);
    const page = await callDesktop(ctx, { kind: "local" }, {
      bot: "bot-1",
      name: "snapshot",
      arguments: { url: "https://example.com", app: "Chrome" },
    });
    expect(page.ok).toBe(true);
    expect(page.text).toBe("page");
    const repl = calls.find((call) => call.command === "aside" && call.args[0] === "repl");
    const script = repl?.args[1] ?? "";
    expect(script).toContain("incognito: true");
    expect(script).toContain("https://example.com");
    expect(repl?.args.join(" ")).not.toContain("--computer-use");
    expect(repl?.args.join(" ")).not.toContain("save-sessions");
    expect(calls.some((call) => call.command === "agent-desktop")).toBe(false);
    const finder = await callDesktop(ctx, { kind: "local" }, { bot: "bot-1", name: "snapshot", arguments: { app: "Finder" } });
    expect(finder.text).toBe("Finder row");
    expect(calls.some((call) => call.command === "agent-desktop" && call.args.includes("Finder"))).toBe(true);
  });

  it("reports permissions without private status text and stores the Aside choice", async () => {
    const { ctx } = context();
    const hidden = await callDesktop({ ...ctx, platform: "linux" }, { kind: "local" }, { bot: "local", name: "mac_status" });
    expect(hidden.ok).toBe(false);
    const status = await callDesktop(ctx, { kind: "local" }, { bot: "local", name: "mac_status" });
    expect(status.text).not.toContain("secret-phrase");
    expect(status.text).toContain("agent-desktop permissions --guide");
    expect(status.text).toContain('"pinned":true');
    const saved = await callDesktop(ctx, { kind: "local" }, { bot: "local", name: "mac_setting", arguments: { aside: "true" } });
    expect(saved.text).toBe('{"aside":true}');
    const guide = await callDesktop(ctx, { kind: "local" }, { bot: "local", name: "mac_guide" });
    expect(guide.text).toBe("permissions guide started");
  });
});

function context(options: { clock?: { t: number }; version?: string } = {}): {
  ctx: DesktopContext;
  calls: { command: string; args: readonly string[]; stdin?: string }[];
} {
  const clock = options.clock ?? { t: Date.parse("2026-01-02T03:04:05.000Z") };
  const version = options.version;
  const dataDir = mkdtempSync(join(tmpdir(), "maru-mac-desktop-"));
  directories.push(dataDir);
  const calls: { command: string; args: readonly string[]; stdin?: string }[] = [];
  const run: CommandRunner = (command, args, stdin) => {
    calls.push(stdin === undefined ? { command, args } : { command, args, stdin });
    return Promise.resolve(reply(command, args, version));
  };
  return { ctx: { dataDir, now: () => new Date(clock.t), run, platform: "darwin" }, calls };
}

function reply(command: string, args: readonly string[], version: string | undefined): CommandResult {
  if (command === "agent-desktop" && args[0] === "version") {
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { version: version ?? "1.3.1" } }), stderr: "" };
  }
  if (command === "agent-desktop" && args[0] === "status") {
    return {
      code: 0,
      stdout: JSON.stringify({
        data: { permissions: { accessibility: "granted", screen_recording: "denied" }, clipboard: "secret-phrase" },
      }),
      stderr: "",
    };
  }
  if (command === "agent-desktop" && args[0] === "permissions") {
    return { code: 0, stdout: JSON.stringify({ data: { guide: "started" } }), stderr: "" };
  }
  if (command === "agent-desktop" && args.includes("screenshot")) {
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { data: PNG, scale_factor: 2 } }), stderr: "" };
  }
  if (command === "agent-desktop" && args.includes("snapshot")) {
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { tree: "Finder row", clipboard: "secret-phrase" } }), stderr: "" };
  }
  if (command === "aside" && args[0] === "--version") return { code: 0, stdout: "aside 1.2.3\n", stderr: "" };
  if (command === "aside" && args[0] === "repl") {
    return { code: 0, stdout: `${JSON.stringify({ history: "incognito", ok: true, tree: "page" })}\n<html>secret-page</html>\n`, stderr: "" };
  }
  return { code: 0, stdout: JSON.stringify({ ok: true, data: {} }), stderr: "" };
}
