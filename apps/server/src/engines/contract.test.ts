import { describe, expect, it } from "vitest";
import { checkEngineContract } from "./contract.js";
import { ENGINES, WORKER_ENGINES } from "./worker.js";
import type { WorkerEngine } from "./worker.js";
import { WORKER_RUN_ENGINES } from "../workers/launch.js";

const LAUNCHERS = ["claude", "codex", "cursor"] as const;

describe("checkEngineContract", () => {
  it("finds no problem in the engines the server ships", () => {
    for (const name of WORKER_ENGINES) {
      expect(checkEngineContract(ENGINES[name], Object.keys(WORKER_RUN_ENGINES))).toEqual([]);
    }
  });

  it("reports an engine with no launcher", () => {
    expect(checkEngineContract(ENGINES.codex, ["claude", "cursor"])).toEqual(["no launcher"]);
  });

  it("reports an engine with no permission mode", () => {
    const bare: WorkerEngine = { ...ENGINES.cursor, modes: {} };
    expect(checkEngineContract(bare, LAUNCHERS)).toEqual(["no permission mode"]);
  });

  it("reports every problem at once", () => {
    const bare: WorkerEngine = { ...ENGINES.claude, modes: {} };
    expect(checkEngineContract(bare, [])).toEqual(["no launcher", "no permission mode"]);
  });
});
