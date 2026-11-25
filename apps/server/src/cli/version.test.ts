import { describe, expect, it } from "vitest";
import { parseArgs, run } from "./run.js";

describe("maru --version", () => {
  it("prints the shared release version", async () => {
    expect(parseArgs(["--version"])).toEqual({ command: "version" });
    expect(parseArgs(["-v"])).toEqual({ command: "version" });
    const result = await run(["--version"]);
    expect(result).toEqual({ exitCode: 0, stdout: "0.1.0\n", stderr: "" });
    const short = await run(["-v"]);
    expect(short.stdout).toBe("0.1.0\n");
  });

  it("rejects an extra argument", () => {
    expect(() => parseArgs(["--version", "extra"])).toThrow(/unexpected argument/);
    expect(() => parseArgs(["-v", "extra"])).toThrow(/unexpected argument/);
  });
});
