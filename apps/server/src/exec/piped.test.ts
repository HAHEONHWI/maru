import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { systemPath } from "../test/system-path.test-util.js";
import { STDIN_FAILED_MARK, pipedScript } from "./script.js";

const SECRET = "piped-secret-value-9f3a";

afterEach(() => {
  removeTempHomes();
});

/** Runs the ssh pipe script with only a home directory and the system PATH. */
function run(home: string, argv: readonly string[], stdinFrom: string): { code: number | null; stdout: string; stderr: string } {
  const ran = spawnSync("/bin/sh", ["-c", pipedScript(argv, null, stdinFrom)], {
    env: { HOME: home, PATH: systemPath() },
    encoding: "utf8",
    timeout: 15_000,
  });
  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

describe("a pipe on an ssh device", () => {
  it("redacts a file before the output leaves the device", () => {
    const { home } = tempHome();
    writeFileSync(join(home, "secret.txt"), `${SECRET}\n`);
    const ran = run(home, ["cat"], "~/secret.txt");
    expect(ran.code).toBe(0);
    expect(ran.stdout).toBe("[redacted]\n");
    expect(`${ran.stdout}\n${ran.stderr}`).not.toContain(SECRET);
  });

  it("redacts a command piped into another command", () => {
    const { home } = tempHome();
    writeFileSync(join(home, "secret.txt"), `${SECRET}\n`);
    const ran = run(home, ["cat"], "cat ~/secret.txt");
    expect(ran.code).toBe(0);
    expect(ran.stdout).toContain("[redacted]");
    expect(`${ran.stdout}\n${ran.stderr}`).not.toContain(SECRET);
  });

  it("does not print the secret when the producer fails", () => {
    const { home } = tempHome();
    writeFileSync(join(home, "secret.txt"), `${SECRET}\n`);
    const ran = run(home, ["cat"], "cat ~/secret.txt; exit 4");
    expect(ran.code).toBe(1);
    expect(ran.stderr).toContain(STDIN_FAILED_MARK);
    expect(`${ran.stdout}\n${ran.stderr}`).not.toContain(SECRET);
  });
});
