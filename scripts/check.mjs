#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string} title
 * @param {string} command
 * @param {string[]} args
 * @param {{ optional?: boolean, missingMessage?: string }} [opts]
 */
function step(title, command, args, opts = {}) {
  console.log(`\n==> ${title}`);
  if (opts.optional) {
    const probe = spawnSync("sh", ["-c", `command -v ${command}`], {
      encoding: "utf8",
    });
    if (probe.status !== 0) {
      console.log(
        opts.missingMessage ??
          `skip: ${command} not installed (CI installs it; see scripts/cloud-agent-setup.sh)`,
      );
      return;
    }
  }
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
    shell: false,
  });
  if (result.status) {
    console.error(`\ncheck failed at: ${title}`);
    process.exit(result.status ?? 1);
  }
}

function shellScripts() {
  return readdirSync(path.join(root, "scripts"))
    .filter((name) => name.endsWith(".sh"))
    .map((name) => path.join("scripts", name))
    .sort();
}

const scripts = shellScripts();

step("shellcheck scripts/*.sh", "shellcheck", scripts, {
  optional: true,
  missingMessage:
    "skip: shellcheck not installed (CI uses v0.10.0; cloud-agent-setup.sh installs it on Cursor VMs)",
});

step("actionlint", "actionlint", [], {
  optional: true,
  missingMessage:
    "skip: actionlint not installed (CI uses v1.7.7; cloud-agent-setup.sh installs it on Cursor VMs)",
});

const markdownlintCli = path.join(
  root,
  "node_modules",
  "markdownlint-cli2",
  "markdownlint-cli2-bin.mjs",
);
step("markdownlint", process.execPath, [
  markdownlintCli,
  "--config",
  ".markdownlint.jsonc",
  "**/*.md",
  "#**/node_modules",
  "#CHANGELOG.md",
  "#.ui-audit",
  "#skills/{obsidian-*,json-canvas,defuddle,knap}/**",
]);

step("notices:check", "npm", ["run", "notices:check"]);
step("check:case-collisions", "npm", ["run", "check:case-collisions"]);
step("build:deps", "npm", ["run", "build", "-w", "@chaeyn/maru-protocol", "-w", "@chaeyn/maru-runner", "-w", "@chaeyn/maru-sign-in", "-w", "@chaeyn/maru-memory-import"]);
step("lint", "npm", ["run", "lint"]);
step("typecheck", "npm", ["run", "typecheck"]);
if (process.env.MARU_CHECK_SKIP_TESTS === "1") {
  console.log("\n==> test:changed\nskip: MARU_CHECK_SKIP_TESTS=1 (the full suite runs next)");
} else {
  step("test:changed", "npm", ["run", "test:changed"]);
}
step("build", "npm", ["run", "build"]);

console.log("\ncheck passed");
