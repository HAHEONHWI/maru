import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function setup(): () => void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const tsc = resolve(root, "node_modules/typescript/lib/tsc.js");
  for (const project of ["packages/protocol/tsconfig.build.json", "packages/runner/tsconfig.build.json"]) {
    execFileSync(process.execPath, [tsc, "-p", project], {
      cwd: root,
      stdio: "inherit",
    });
  }
  const base = join(tmpdir(), "maru-test-runs");
  mkdirSync(base, { recursive: true });
  const runDir = mkdtempSync(join(base, "run-"));
  process.env["TMPDIR"] = runDir;
  return () => {
    execFileSync(process.execPath, [resolve(root, "scripts/sweep-test-processes.mjs"), runDir], { stdio: "inherit" });
  };
}
