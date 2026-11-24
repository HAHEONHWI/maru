import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import {
  agentSource,
  chooseRoot,
  CLAUDE_CODE_ALLOW,
  CODEX_ALLOW,
  defaultClaudeRoot,
  defaultCodexRoot,
  GROK_BOT_ALLOW,
  grokAppDataDir,
  matchesAllowlist,
  searchGrokRoot,
  type AllowRule,
} from "./registry.js";

const AGENT = "00000000-0000-4000-8000-000000000001";

afterEach(() => {
  removeTempHomes();
});

describe("allowlist globs", () => {
  const cases: { readonly path: string; readonly allow: readonly AllowRule[]; readonly match: boolean }[] = [
    { path: "skills/synced/id/SKILL.md", allow: CLAUDE_CODE_ALLOW, match: false },
    { path: "skills/mine/SKILL.md", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "skills/mine/extra/notes.md", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "skills/.system/vendor/SKILL.md", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "skills/.system/vendor/SKILL.md", allow: CODEX_ALLOW, match: false },
    { path: "sessions/2026/01/02/rollout-a.jsonl", allow: CODEX_ALLOW, match: true },
    { path: "sessions/2026/01/rollout-a.jsonl", allow: CODEX_ALLOW, match: false },
    { path: "commands/foo.md", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "commands/group/name.md", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "prompts/hello.md", allow: CODEX_ALLOW, match: true },
    { path: "prompts/sub/a.md", allow: CODEX_ALLOW, match: false },
    { path: "abc.jsonl.tmp", allow: [{ include: "*.jsonl" }], match: false },
    { path: "abc.jsonl", allow: [{ include: "*.jsonl" }], match: true },
    { path: "projects/demo/session.jsonl.tmp", allow: CLAUDE_CODE_ALLOW, match: false },
    { path: "projects/demo/session/subagents/agent-1.jsonl", allow: CLAUDE_CODE_ALLOW, match: true },
    { path: "projects/demo/session/subagents/agent-1.meta.json", allow: CLAUDE_CODE_ALLOW, match: false },
    { path: "projects/demo/session/tool-results/out.jsonl", allow: CLAUDE_CODE_ALLOW, match: false },
    { path: "memories/skills/name/SKILL.md", allow: CODEX_ALLOW, match: true },
    { path: "../auth.json", allow: CODEX_ALLOW, match: false },
    { path: "/auth.json", allow: CODEX_ALLOW, match: false },
    { path: "auth.json", allow: CODEX_ALLOW, match: false },
    { path: "workflows/demo/SKILL.md", allow: GROK_BOT_ALLOW, match: true },
    { path: `agents/${AGENT}/profile.json`, allow: GROK_BOT_ALLOW, match: true },
    { path: `agents/${AGENT}/settings.json`, allow: GROK_BOT_ALLOW, match: false },
    { path: "source-map.json", allow: GROK_BOT_ALLOW, match: false },
    { path: "deleted-agents.json", allow: GROK_BOT_ALLOW, match: true },
  ];

  it.each(cases)("$path", ({ path, allow, match }) => {
    expect(matchesAllowlist(path, allow)).toBe(match);
  });
});

describe("default roots", () => {
  it("uses the env override, then the home directory", () => {
    expect(defaultClaudeRoot({ CLAUDE_CONFIG_DIR: "/home/test/claude" }, "/home/test", "linux")).toBe("/home/test/claude");
    expect(defaultClaudeRoot({ CLAUDE_CONFIG_DIR: "" }, "/home/test", "linux")).toBe("/home/test/.claude");
    expect(defaultClaudeRoot({}, "/home/test", "linux")).toBe("/home/test/.claude");
    expect(defaultClaudeRoot({ USERPROFILE: "C:\\Users\\test" }, "C:\\ignored", "win32")).toBe("C:\\Users\\test\\.claude");
    expect(defaultCodexRoot({ CODEX_HOME: "/home/test/codex" }, "/home/test", "linux")).toBe("/home/test/codex");
    expect(defaultCodexRoot({}, "/home/test", "darwin")).toBe("/home/test/.codex");
    expect(defaultCodexRoot({}, "C:\\Users\\test", "win32")).toBe("C:\\Users\\test\\.codex");
  });

  it("names the platform app-data directory for Grok Bot", () => {
    expect(grokAppDataDir({}, "/home/test", "linux")).toBe("/home/test/.config");
    expect(grokAppDataDir({ XDG_CONFIG_HOME: "/home/test/cfg" }, "/home/test", "linux")).toBe("/home/test/cfg");
    expect(grokAppDataDir({}, "/Users/test", "darwin")).toBe("/Users/test/Library/Application Support");
    expect(grokAppDataDir({ APPDATA: "C:\\Users\\test\\AppData\\Roaming" }, "C:\\Users\\test", "win32")).toBe(
      "C:\\Users\\test\\AppData\\Roaming",
    );
    expect(grokAppDataDir({}, "C:\\Users\\test", "win32")).toBe("C:\\Users\\test\\AppData\\Roaming");
  });
});

describe("searchGrokRoot", () => {
  it("returns the only folder whose layout matches", async () => {
    const { home } = tempHome();
    const app = join(home, ".config", "DemoApp");
    qualify(app);
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBe(app);
    await expect(chooseRoot(agentSource("grok-bot"), undefined, {}, home, "linux")).resolves.toBe(app);
    await expect(chooseRoot(agentSource("grok-bot"), "/home/test/demo", {}, home, "linux")).resolves.toBe("/home/test/demo");
  });

  it("asks for --from when zero or several folders match", async () => {
    const { home } = tempHome();
    mkdirSync(join(home, ".config"), { recursive: true });
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBeNull();
    await expect(chooseRoot(agentSource("grok-bot"), undefined, {}, home, "linux")).resolves.toBeNull();
    qualify(join(home, ".config", "One"));
    qualify(join(home, ".config", "Two"));
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBeNull();
  });

  it("ignores a profile without a marker and does not follow a symlink", async () => {
    const { home } = tempHome();
    const bare = join(home, ".config", "Bare");
    mkdirSync(join(bare, "agents", AGENT), { recursive: true });
    writeFileSync(join(bare, "agents", AGENT, "profile.json"), "{}\n");
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBeNull();

    const outside = join(home, "outside");
    qualify(outside, "source-map.json");
    symlinkSync(outside, join(home, ".config", "LinkApp"));
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBeNull();
  });

  it("accepts source-map.json as the marker without reading it", async () => {
    const { home } = tempHome();
    const app = join(home, ".config", "DemoApp");
    qualify(app, "source-map.json");
    await expect(searchGrokRoot({}, home, "linux")).resolves.toBe(app);
  });
});

describe("chooseRoot", () => {
  it("uses the Claude Code and Codex defaults", async () => {
    await expect(chooseRoot(agentSource("claude-code"), undefined, {}, "/home/test", "linux")).resolves.toBe("/home/test/.claude");
    await expect(chooseRoot(agentSource("codex"), undefined, { CODEX_HOME: "/home/test/codex" }, "/home/test", "linux")).resolves.toBe(
      "/home/test/codex",
    );
  });
});

function qualify(dir: string, marker = "deleted-agents.json"): void {
  mkdirSync(join(dir, "agents", AGENT), { recursive: true });
  writeFileSync(join(dir, "agents", AGENT, "profile.json"), "{}\n");
  writeFileSync(join(dir, marker), "{}\n");
}
