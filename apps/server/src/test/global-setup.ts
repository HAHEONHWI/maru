import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Tests import `@chaeyn/maru-protocol`, whose package export points at `dist`. */
export function setup(): void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const tsc = resolve(root, "node_modules/typescript/lib/tsc.js");
  execFileSync(process.execPath, [tsc, "-p", "packages/protocol/tsconfig.build.json"], {
    cwd: root,
    stdio: "inherit",
  });
}
