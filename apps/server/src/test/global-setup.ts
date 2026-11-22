import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function setup(): void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const tsc = resolve(root, "node_modules/typescript/lib/tsc.js");
  for (const project of ["packages/protocol/tsconfig.build.json", "packages/runner/tsconfig.build.json"]) {
    execFileSync(process.execPath, [tsc, "-p", project], {
      cwd: root,
      stdio: "inherit",
    });
  }
}
