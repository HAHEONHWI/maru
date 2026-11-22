import { describe, expect, it } from "vitest";
import { ENGINES } from "../engines/index.js";
import type { Runner } from "../engines/index.js";
import { checkEngines, doctorExitCode, engineCheck, engineDetail, formatDoctor, readEngineFacts } from "./doctor.js";

const LAUNCHERS = ["claude", "codex", "cursor", "copilot"] as const;

function fakeRunner(answers: Readonly<Record<string, { readonly code: number | null; readonly stdout: string }>>): {
  readonly run: Runner;
  readonly calls: string[];
} {
  const calls: string[] = [];
  const run: Runner = (bin, args) => {
    const call = [bin, ...args].join(" ");
    calls.push(call);
    return Promise.resolve(answers[call] ?? { code: null, stdout: "" });
  };
  return { run, calls };
}

describe("engine checks in maru doctor", () => {
  it("reports each engine, and a missing CLI is not a failure", async () => {
    const { run, calls } = fakeRunner({
      "claude --version": { code: 0, stdout: "9.9.9 (Claude Code)\n" },
      "claude auth status": { code: 0, stdout: "" },
      "cursor-agent --version": { code: 0, stdout: "2099.01.01-test\n" },
      "cursor-agent status": { code: 1, stdout: "" },
      "copilot --version": { code: 0, stdout: "1.0.0-test\n" },
    });
    const checks = await checkEngines(LAUNCHERS, run);
    expect(formatDoctor(checks)).toBe(
      [
        "ok engine-claude: Claude Code 9.9.9 (Claude Code), signed in; modes read-only, guarded, workspace, full; capabilities steer, stop, rerun, terminal, transcript",
        "ok engine-codex: Codex is not installed; modes read-only, workspace, full; capabilities steer, stop, rerun, terminal, transcript",
        "ok engine-cursor: Cursor CLI 2099.01.01-test, signed out; modes guarded, full; capabilities steer, stop, rerun, terminal",
        "ok engine-copilot: GitHub Copilot 1.0.0-test, sign-in unknown; modes guarded; capabilities steer, stop, rerun, transcript",
        "",
      ].join("\n"),
    );
    expect(doctorExitCode(checks)).toBe(0);
    expect(calls).not.toContain("codex login status");
  });

  it("fails doctor when an engine breaks the contract", async () => {
    const { run } = fakeRunner({});
    const checks = await checkEngines(["claude", "cursor", "copilot"], run);
    expect(checks.map((check) => check.ok)).toEqual([true, false, true, true]);
    expect(checks[1]).toEqual({ name: "engine-codex", ok: false, detail: "contract broken: no launcher" });
    expect(doctorExitCode(checks)).toBe(1);
  });

  it("reads the sign-in state only for an installed engine", async () => {
    const { run } = fakeRunner({ "codex --version": { code: 0, stdout: "codex-cli 9.9.9\n" } });
    expect(await readEngineFacts(ENGINES.codex, run)).toEqual({ installed: true, version: "codex-cli 9.9.9", signIn: "unknown" });
    expect(await readEngineFacts(ENGINES.claude, run)).toEqual({ installed: false, version: null, signIn: "unknown" });
  });

  it("joins several contract problems", () => {
    const facts = { installed: false, version: null, signIn: "unknown" } as const;
    expect(engineCheck(ENGINES.cursor, facts, ["no launcher", "no permission mode"]).detail).toBe(
      "contract broken: no launcher; no permission mode",
    );
    expect(engineDetail(ENGINES.cursor, facts)).toBe("Cursor CLI is not installed; modes guarded, full; capabilities steer, stop, rerun, terminal");
  });
});
