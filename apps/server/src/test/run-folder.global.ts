import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function setup(): () => void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const before = process.env["TMPDIR"];
  const runDir = mkdtempSync(join(tmpdir(), "r-"));
  process.env["TMPDIR"] = runDir;
  return () => {
    if (before === undefined) delete process.env["TMPDIR"];
    else process.env["TMPDIR"] = before;
    execFileSync(process.execPath, [resolve(root, "scripts/sweep-test-processes.mjs"), runDir], { stdio: "inherit" });
  };
}
