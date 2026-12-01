import { describe, expect, it } from "vitest";
import type { PermissionMode } from "@chaeyn/maru-protocol";
import {
  ENGINES,
  WORKER_ENGINES,
  detectEngine,
  engineCapabilities,
  engineModes,
  launchArgs,
  parseVersion,
  readSignIn,
} from "./index.js";
import { readSignInDetail } from "./worker.js";
import { fullAccessArgs } from "./worker.js";
import type { Runner } from "./index.js";

const versionRunner = (stdout: string, code: number | null = 0): Runner => () => Promise.resolve({ code, stdout });

describe("worker engines", () => {
  it("lists the worker engines, the ACP engines last", () => {
    expect(WORKER_ENGINES).toEqual(["claude", "codex", "cursor", "copilot", "auggie", "kiro", "grok", "antigravity"]);
  });

  it("describes the Cursor CLI as an ACP engine with no terminal, run as cursor-agent, with a JSON status command", () => {
    expect(ENGINES.cursor).toMatchObject({
      name: "cursor",
      label: "Cursor CLI",
      bin: "cursor-agent",
      installDirs: [],
      versionArgs: ["--version"],
      signInArgs: ["status", "--format", "json"],
      signInField: "isAuthenticated",
      transcript: "live",
    });
    expect(engineCapabilities(ENGINES.cursor)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  it("describes GitHub Copilot as an ACP engine with no terminal", () => {
    expect(ENGINES.copilot).toMatchObject({ name: "copilot", label: "GitHub Copilot", bin: "copilot", versionArgs: ["--version"], signInArgs: null, transcript: "live" });
    expect(engineCapabilities(ENGINES.copilot)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  it("describes Auggie as an ACP engine with no terminal", () => {
    expect(ENGINES.auggie).toMatchObject({ name: "auggie", label: "Auggie", bin: "auggie", installDirs: [], versionArgs: ["--version"], signInArgs: null, transcript: "live" });
    expect(engineCapabilities(ENGINES.auggie)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  it("describes Kiro as an ACP engine with no terminal", () => {
    expect(ENGINES.kiro).toMatchObject({ name: "kiro", label: "Kiro", bin: "kiro-cli", versionArgs: ["--version"], signInArgs: null, transcript: "live" });
    expect(engineCapabilities(ENGINES.kiro)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  it("describes Grok Build as an ACP engine with no terminal", () => {
    expect(ENGINES.grok).toMatchObject({ name: "grok", label: "Grok Build", bin: "grok", versionArgs: ["--version"], signInArgs: null, transcript: "live" });
    expect(engineCapabilities(ENGINES.grok)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  it("describes Antigravity as an ACP engine with no terminal, run as agy", () => {
    expect(ENGINES.antigravity).toMatchObject({ name: "antigravity", label: "Antigravity", bin: "agy", installDirs: [], versionArgs: ["--version"], signInArgs: null, transcript: "live" });
    expect(engineCapabilities(ENGINES.antigravity)).toEqual(["steer", "stop", "rerun", "transcript"]);
  });

  const modeCases: readonly [string, readonly PermissionMode[], Readonly<Partial<Record<PermissionMode, readonly string[]>>>][] =
    [
      ["claude", ["read-only", "guarded", "workspace", "full"], ENGINES.claude.modes],
      ["codex", ["read-only", "workspace", "full"], ENGINES.codex.modes],
      ["cursor", ["guarded"], ENGINES.cursor.modes],
    ];

  for (const [name, modes, launch] of modeCases) {
    it(`reports the modes ${name} can enforce`, () => {
      expect(engineModes(ENGINES[name as keyof typeof ENGINES])).toEqual(modes);
    });

    it(`maps each enforced ${name} mode to its flags`, () => {
      const engine = ENGINES[name as keyof typeof ENGINES];
      for (const mode of modeCases.flatMap(([, all]) => all)) {
        const expected = launch[mode];
        expect(launchArgs(engine, mode)).toEqual(expected ?? null);
      }
    });
  }

  it("starts Claude Code and Codex with nothing left to approve", () => {
    expect(fullAccessArgs(ENGINES.claude)).toEqual(["--dangerously-skip-permissions"]);
    expect(fullAccessArgs(ENGINES.codex)).toEqual(["--dangerously-bypass-approvals-and-sandbox"]);
  });

  it("hides the controls an engine cannot honour", () => {
    expect(engineCapabilities(ENGINES.claude)).toEqual(["steer", "stop", "rerun", "terminal", "transcript"]);
    expect(engineCapabilities(ENGINES.codex)).toEqual(["steer", "stop", "rerun", "terminal", "transcript"]);
    expect(engineCapabilities(ENGINES.cursor)).not.toContain("terminal");
    expect(engineCapabilities(ENGINES.copilot)).not.toContain("terminal");
  });

  it("parses the first non-empty version line", () => {
    expect(parseVersion("")).toBeNull();
    expect(parseVersion("  \n\t\n")).toBeNull();
    expect(parseVersion("1.2.3\n")).toBe("1.2.3");
    expect(parseVersion("\n\n  1.2.3 extra  \nsecond line")).toBe("1.2.3 extra");
    expect(parseVersion("x".repeat(100))).toHaveLength(80);
  });

  it("detects an installed engine", async () => {
    expect(await detectEngine(ENGINES.codex, versionRunner("0.166.0\n"))).toEqual({
      installed: true,
      version: "0.166.0",
    });
  });

  it("treats a missing engine as not installed", async () => {
    expect(await detectEngine(ENGINES.cursor, versionRunner("", null))).toEqual({ installed: false, version: null });
    expect(await detectEngine(ENGINES.cursor, versionRunner("", 127))).toEqual({ installed: false, version: null });
    expect(await detectEngine(ENGINES.cursor, versionRunner("\n\n", 0))).toEqual({ installed: false, version: null });
  });

  it("reads sign-in status from the exit code", async () => {
    expect(await readSignIn(ENGINES.claude, versionRunner("", 0))).toBe("signed-in");
    expect(await readSignIn(ENGINES.codex, versionRunner("", 1))).toBe("signed-out");
    expect(await readSignIn(ENGINES.cursor, versionRunner("", null))).toBe("unknown");
  });

  it("reads sign-in status from a JSON field when the engine names one", async () => {
    expect(await readSignIn(ENGINES.cursor, versionRunner('{"isAuthenticated":false}', 0))).toBe("signed-out");
    expect(await readSignIn(ENGINES.cursor, versionRunner('{"isAuthenticated":true}', 0))).toBe("signed-in");
    expect(await readSignIn(ENGINES.cursor, versionRunner("", 0))).toBe("unknown");
    expect(await readSignIn(ENGINES.copilot, versionRunner('{"isAuthenticated":true}', 0))).toBe("unknown");
  });

  it("reports unknown sign-in when the engine has no status command", async () => {
    const engine = { ...ENGINES.claude, signInArgs: null };
    expect(await readSignIn(engine, versionRunner("", 0))).toBe("unknown");
  });

  it("reads the Claude account email from the status JSON only while signed in", async () => {
    const status = '{"loggedIn":true,"email":" person@example.com "}';
    expect(await readSignInDetail(ENGINES.claude, versionRunner(status, 0))).toEqual({ state: "signed-in", identity: "person@example.com" });
    expect(await readSignInDetail(ENGINES.claude, versionRunner(status, 1))).toEqual({ state: "signed-out", identity: null });
    expect(await readSignInDetail(ENGINES.claude, versionRunner("not json", 0))).toEqual({ state: "signed-in", identity: null });
  });
});
