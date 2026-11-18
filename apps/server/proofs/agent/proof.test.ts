import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ENGINES, type EngineId } from "./engines.ts";
import { CHECKS, runProof, type CheckName, type Status } from "./proof.ts";

const fakeAgent = fileURLToPath(new URL("./fake-agent.ts", import.meta.url));

function run(engine: EngineId, faults: string[] = []) {
  return runProof(ENGINES[engine], {
    command: [process.execPath, fakeAgent],
    env: { ...process.env, FAKE_ACP_ENGINE: engine, FAKE_ACP_FAULTS: faults.join(",") },
    turnTimeoutMs: 10_000,
    cancelWithinMs: 3_000,
  });
}

const statuses = (results: Awaited<ReturnType<typeof run>>): Record<CheckName, Status> =>
  Object.fromEntries(results.map((result) => [result.check, result.status])) as Record<CheckName, Status>;

describe.each(["claude-code", "codex"] as const)("the agent proof against a fake %s adapter", (engine) => {
  it("passes every check when the agent behaves", async () => {
    const results = await run(engine);
    expect(results.map((result) => result.check)).toEqual([...CHECKS]);
    expect(results.filter((result) => result.status !== "pass")).toEqual([]);
    const detail = (check: CheckName) => results.find((result) => result.check === check)?.detail ?? "";
    expect(detail("adapter")).toBe(`${ENGINES[engine].adapter.package}@${ENGINES[engine].adapter.version}, ACP protocol 1`);
    expect(detail("models")).toContain("synthetic-model-large");
    expect(detail("turn-cost")).toMatch(/Maru sent \d+ bytes; the CLI sent \d+ input tokens/);
  });

  it.each([
    ["keeps-tools", ["tools-off"]],
    ["ignores-cancel", ["cancel"]],
    ["forgets-context", ["replay"]],
  ] as const)("with the fault %s fails only %j", async (fault, failing) => {
    const result = statuses(await run(engine, [fault]));
    for (const check of CHECKS) expect([check, result[check]]).toEqual([check, failing.includes(check as never) ? "fail" : "pass"]);
  });

  it("reports a signed-out CLI as a failed sign-in and failed turns", async () => {
    const result = statuses(await run(engine, ["signed-out"]));
    expect(result).toMatchObject({ adapter: "pass", "sign-in": "fail", models: "pass", replay: "fail", "turn-cost": "skip" });
  });
});

describe("a missing adapter", () => {
  it("fails the adapter check and skips the rest", async () => {
    const results = await runProof(ENGINES["claude-code"], {
      command: [process.execPath, "-e", "process.exit(3)"],
      env: process.env,
      turnTimeoutMs: 1_000,
      cancelWithinMs: 1_000,
    });
    expect(statuses(results)).toEqual(Object.fromEntries(CHECKS.map((check) => [check, check === "adapter" ? "fail" : "skip"])));
  });
});

describe("what the proof prints", () => {
  it("never carries an account's email or label", async () => {
    const text = JSON.stringify(await run("claude-code"));
    expect(text).not.toContain("Test Person");
    expect(text).not.toMatch(/[\w.+-]+@[a-z][\w-]*\.[a-z]{2,}/i);
  });
});
