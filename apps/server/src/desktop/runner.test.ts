import { describe, expect, it } from "vitest";
import { spawnCommand } from "./runner.js";

describe("spawnCommand", () => {
  it("resolves with the exit code when the command exits without reading its input", async () => {
    const input = "x".repeat(4 * 1024 * 1024);
    const result = await spawnCommand(process.execPath, ["-e", "process.exit(3)"], input);
    expect(result.code).toBe(3);
  });

  it("passes input to a command that reads it", async () => {
    const result = await spawnCommand(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], "hello");
    expect(result).toEqual({ code: 0, stdout: "hello", stderr: "" });
  });
});
