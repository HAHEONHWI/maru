import { describe, expect, it } from "vitest";
import { detectAgents } from "../agents/detect.js";
import type { Runner } from "../engines/worker.js";
import { detectDesktopAgents } from "./mac-detect.js";

describe("agent-desktop detection", () => {
  it("reports an installed CLI and ignores a missing one", async () => {
    const installed: Runner = (engine) => {
      if (engine.bin === "agent-desktop") return Promise.resolve({ code: 0, stdout: "1.3.1\n" });
      return Promise.resolve({ code: 1, stdout: "" });
    };
    expect(await detectDesktopAgents(installed)).toEqual([{ name: "agent-desktop", version: "1.3.1", signedIn: null }]);
    const missing: Runner = () => Promise.resolve({ code: null, stdout: "", checked: ["agent-desktop"] });
    expect(await detectDesktopAgents(missing)).toEqual([]);
  });

  it("adds agent-desktop beside worker engines only when it is installed", async () => {
    const run: Runner = (engine) => {
      if (engine.bin === "agent-desktop") return Promise.resolve({ code: 0, stdout: "1.3.1\n" });
      return Promise.resolve({ code: 1, stdout: "" });
    };
    expect(await detectAgents(run)).toEqual([{ name: "agent-desktop", version: "1.3.1", signedIn: null }]);
  });
});
