import { describe, expect, it } from "vitest";
import { detectAgents } from "../agents/detect.js";
import type { Runner } from "../engines/worker.js";
import { detectDesktopAgents } from "./mac-detect.js";

describe("desktop CLI detection", () => {
  it("reports installed CLIs and ignores a missing one", async () => {
    const installed: Runner = (engine) => {
      if (engine.bin === "cua-driver") return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n" });
      if (engine.bin === "aside") return Promise.resolve({ code: 0, stdout: "aside 1.2.3\n" });
      return Promise.resolve({ code: 1, stdout: "" });
    };
    expect(await detectDesktopAgents(installed, "darwin")).toEqual([
      { name: "cua-driver", version: "cua-driver 0.62.1", signedIn: null },
      { name: "aside", version: "aside 1.2.3", signedIn: null },
    ]);
    const missing: Runner = () => Promise.resolve({ code: null, stdout: "", checked: ["cua-driver"] });
    expect(await detectDesktopAgents(missing, "darwin")).toEqual([]);
  });

  it("keeps a found CLI when the other one is missing", async () => {
    const run: Runner = (engine) => {
      if (engine.bin === "cua-driver") return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n" });
      return Promise.resolve({ code: 1, stdout: "" });
    };
    expect(await detectDesktopAgents(run, "darwin")).toEqual([{ name: "cua-driver", version: "cua-driver 0.62.1", signedIn: null }]);
    expect(await detectAgents(run, "darwin")).toEqual([{ name: "cua-driver", version: "cua-driver 0.62.1", signedIn: null }]);
  });

  it("reads the version of the cua-driver bundled with Maru before one on the path", async () => {
    const bundled = "/Applications/Maru.app/Contents/Resources/cua-driver/cua-driver";
    const run: Runner = (engine) => Promise.resolve(engine.bin === bundled ? { code: 0, stdout: "cua-driver 0.62.1\n" } : { code: 1, stdout: "" });
    expect(await detectDesktopAgents(run, "darwin", () => Promise.resolve({ kind: "bundled", path: bundled }))).toEqual([
      { name: "cua-driver", version: "cua-driver 0.62.1", signedIn: null },
    ]);
    expect(await detectDesktopAgents(run, "darwin", () => Promise.resolve({ kind: "installed" }))).toEqual([]);
  });

  it("does not report cua-driver on a device that is not a Mac", async () => {
    const run: Runner = (engine) => {
      if (engine.bin === "cua-driver") return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n" });
      return Promise.resolve({ code: 1, stdout: "" });
    };
    expect(await detectDesktopAgents(run, "linux")).toEqual([]);
    expect(await detectAgents(run, "linux")).toEqual([]);
  });
});
