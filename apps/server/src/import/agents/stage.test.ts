import { lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import { CLAUDE_CODE_ALLOW, CODEX_ALLOW, GROK_BOT_ALLOW, type AllowRule } from "./registry.js";
import { copyRegularFile, listAllowlisted, makePrivateDir } from "./stage.js";

const AGENT = "00000000-0000-4000-8000-000000000001";
const AUTH = "fixture-auth-value\n";
const CREDENTIAL = "fixture-credential-value\n";

afterEach(() => {
  removeTempHomes();
});

describe("allowlisted copy", () => {
  it("copies only the files each source names", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const root = join(home, "source");
    writeFixture(root);

    const claude = await stage(dataDir, root, "claude", CLAUDE_CODE_ALLOW);
    expect(claude).toEqual([
      "CLAUDE.md",
      "commands/foo.md",
      "commands/group/bar.md",
      "projects/demo/memory/MEMORY.md",
      "projects/demo/session.jsonl",
      "skills/.system/vendor/SKILL.md",
      "skills/mine/SKILL.md",
    ]);

    const codex = await stage(dataDir, root, "codex", CODEX_ALLOW);
    expect(codex).toEqual([
      "AGENTS.md",
      "archived_sessions/rollout-old.jsonl",
      "memories/MEMORY.md",
      "memories/skills/name/SKILL.md",
      "prompts/hello.md",
      "session_index.jsonl",
      "sessions/2026/01/02/rollout-demo.jsonl",
      "skills/mine/SKILL.md",
      "skills/synced/id/SKILL.md",
    ]);

    const grok = await stage(dataDir, root, "grok", GROK_BOT_ALLOW);
    expect(grok).toEqual([
      `agents/${AGENT}/profile.json`,
      "deleted-agents.json",
      "workflows/demo/SKILL.md",
    ]);

    const copied = join(dataDir, "import", "codex");
    expect(lstatSync(copied).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(copied, "AGENTS.md")).mode & 0o777).toBe(0o600);
    expect(treeText(join(dataDir, "import"))).not.toContain("fixture-auth-value");
    expect(treeText(join(dataDir, "import"))).not.toContain("fixture-credential-value");
    expect(readFileSync(join(root, "auth.json"), "utf8")).toBe(AUTH);
  });
});

async function stage(dataDir: string, root: string, name: string, rules: readonly AllowRule[]): Promise<string[]> {
  const relative = `import/${name}`;
  const dest = await makePrivateDir(dataDir, relative);
  const files = await listAllowlisted(root, rules);
  for (const file of files) {
    await copyRegularFile(join(root, ...file.split("/")), join(dest, ...file.split("/")), dest);
  }
  return files;
}

function writeFixture(root: string): void {
  const files = [
    "CLAUDE.md",
    "AGENTS.md",
    "auth.json",
    ".credentials.json",
    "config.toml",
    "settings.json",
    "source-map.json",
    "deleted-agents.json",
    "session_index.jsonl",
    "projects/demo/session.jsonl",
    "projects/demo/session.jsonl.tmp",
    "projects/demo/memory/MEMORY.md",
    "sessions/2026/01/02/rollout-demo.jsonl",
    "sessions/2026/01/rollout-short.jsonl",
    "archived_sessions/rollout-old.jsonl",
    "memories/MEMORY.md",
    "memories/skills/name/SKILL.md",
    "skills/mine/SKILL.md",
    "skills/synced/id/SKILL.md",
    "skills/.system/vendor/SKILL.md",
    "commands/foo.md",
    "commands/group/bar.md",
    "prompts/hello.md",
    "prompts/sub/a.md",
    `agents/${AGENT}/profile.json`,
    `agents/${AGENT}/settings.json`,
    `agents/${AGENT}/store.db`,
    "workflows/demo/SKILL.md",
    "managed-skills/builtin/SKILL.md",
  ];
  for (const file of files) {
    const absolute = join(root, ...file.split("/"));
    mkdirSync(dirname(absolute), { recursive: true });
    const body = file === "auth.json" ? AUTH : file === ".credentials.json" ? CREDENTIAL : `${file}\n`;
    writeFileSync(absolute, body);
  }
  symlinkSync(join(root, "auth.json"), join(root, "prompts", "evil.md"));
  symlinkSync(join(root, "skills", "mine"), join(root, "skills", "linked"), "dir");
}

function treeText(dir: string): string {
  let text = "";
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      text += treeText(absolute);
      continue;
    }
    if (!entry.isFile() || lstatSync(absolute).isSymbolicLink()) continue;
    text += readFileSync(absolute).toString("utf8");
  }
  return text;
}
