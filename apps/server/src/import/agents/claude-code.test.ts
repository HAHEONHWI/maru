import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { readTurnSources } from "../../bots/files.js";
import { cleanBotFolder } from "../../daily/memory.js";
import { migrate, openDatabase } from "../../db/database.js";
import { DATABASE_FILENAME } from "../../daemon/paths.js";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import { composeSystem } from "../../loop/context.js";
import { agentSource } from "./registry.js";
import { runAgentImport, type RunAgentImportInput } from "./run.js";

const NOW = "2026-01-02T03:04:05.000Z";
const TOKEN = "token=fixture-token-value";
const SENTINEL = "IMPORTED-SENTINEL";
const FOLDER = "import/claude-code-2026-01-02";

const CLAUDE = `global instructions\n${SENTINEL}\n`;
const ALPHA = `alpha memory\n${SENTINEL}\n`;
const LOCAL_SOURCE = "from source\n";
const LOCAL_KEPT = "kept local\n";
const BETA = "beta note\n";
const SOLO = "solo notes\n";
const DEMO_SOURCE = "---\nname: Demo Skill\ndescription: A demo skill.\n---\nDo the demo.\n";
const DEMO_WRITTEN = "---\nname: demo\ndescription: A demo skill.\n---\nDo the demo.\n";
const TAKEN_SOURCE = "---\nname: taken\ndescription: From the source.\n---\nSource body.\n";
const TAKEN_KEPT = "---\nname: taken\ndescription: Already here.\n---\nKept body.\n";
const SAME = "---\nname: same\ndescription: Already imported.\n---\nSame body.\n";
const COMMAND_SOURCE = [
  "---",
  "description: Commit the index",
  'argument-hint: "[message]"',
  "allowed-tools: Bash(git)",
  "model: opus-fixture",
  "---",
  "Use $ARGUMENTS then $1.",
  "",
].join("\n");
const COMMAND_WRITTEN = ["---", "name: git-commit", "description: Commit the index", "---", "Use $ARGUMENTS then $1.", ""].join("\n");

const REPORT = `| Kind | Source | Imported |
| --- | --- | --- |
| sessions | 0 | 0 |
| messages | 0 | 0 |
| steps | 0 | 0 |
| memory files | 6 | 4 |
| skills | 4 | 3 |

Skipped:
- file projects/proj-alpha/memory/LOCAL.md: left in place
- secret projects/-work-solo/memory/secret.md: withheld
- skill taken: exists
`;

const ZERO = `| Kind | Source | Imported |
| --- | --- | --- |
| sessions | 0 | 0 |
| messages | 0 | 0 |
| steps | 0 | 0 |
| memory files | 0 | 0 |
| skills | 0 | 0 |

Skipped:

`;

afterEach(() => {
  removeTempHomes();
});

describe("readClaudeCode", () => {
  it("prints zeros for an empty root", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const root = join(home, "empty");
    mkdirSync(root);
    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    migrate(db);
    try {
      const dry = await runAgentImport(input(db, dataDir, root, true));
      expect(dry.report).toBe(ZERO);
      expect(dry.folder).toBe(FOLDER);
      expect(existsSync(join(dataDir, "import"))).toBe(false);
      expect(sourceRows(db)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("copies memory and skills, and withholds a secret", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const root = join(home, "claude");
    writeFixture(root, home);
    const sourceBefore = readFileSync(join(root, "CLAUDE.md"));
    const imported = join(dataDir, "bots", "bot-1", "memory", "imported", "claude-code");
    writeText(join(imported, "demo", "MEMORY.md"), ALPHA);
    writeText(join(imported, "demo", "LOCAL.md"), LOCAL_KEPT);
    writeText(join(dataDir, "skills", "taken", "SKILL.md"), TAKEN_KEPT);
    writeText(join(dataDir, "skills", "taken", "extra.txt"), "keep extra\n");
    writeText(join(dataDir, "skills", "same", "SKILL.md"), SAME);
    const memoryMtime = lstatSync(join(imported, "demo", "MEMORY.md")).mtimeMs;
    const localMtime = lstatSync(join(imported, "demo", "LOCAL.md")).mtimeMs;
    const takenMtime = lstatSync(join(dataDir, "skills", "taken", "SKILL.md")).mtimeMs;
    const sameMtime = lstatSync(join(dataDir, "skills", "same", "SKILL.md")).mtimeMs;

    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    migrate(db);
    try {
      const dry = await runAgentImport(input(db, dataDir, root, true));
      expect(dry.report).toBe(REPORT);
      expect(dry.folder).toBe(FOLDER);
      expect(existsSync(join(dataDir, "import"))).toBe(false);
      expect(existsSync(join(dataDir, "skills", "demo"))).toBe(false);
      expect(existsSync(join(dataDir, "skills", "git-commit"))).toBe(false);
      expect(sourceRows(db)).toEqual([]);
      expect(readFileSync(join(imported, "demo", "LOCAL.md"), "utf8")).toBe(LOCAL_KEPT);

      const real = await runAgentImport(input(db, dataDir, root, false));
      expect(real.report).toBe(dry.report);
      expect(real.folder).toBe(FOLDER);
      expect(readFileSync(join(dataDir, FOLDER, "report.md"), "utf8")).toBe(REPORT);
      expect(mode(join(dataDir, FOLDER, "report.md"))).toBe(0o600);
      expect(existsSync(join(dataDir, FOLDER, "staging"))).toBe(false);
      expect(real.report).not.toContain(TOKEN);
      expect(real.report).not.toContain("fixture-token-value");
      expect(real.report).not.toContain(SENTINEL);

      expect(relativeFiles(imported)).toEqual(
        ["-work-solo/notes.md", "CLAUDE.md", "demo-2/NOTE.md", "demo/LOCAL.md", "demo/MEMORY.md"].sort(),
      );
      expect(readFileSync(join(imported, "CLAUDE.md"))).toEqual(Buffer.from(CLAUDE));
      expect(mode(join(imported, "CLAUDE.md"))).toBe(0o600);
      expect(readFileSync(join(imported, "demo", "MEMORY.md"))).toEqual(Buffer.from(ALPHA));
      expect(lstatSync(join(imported, "demo", "MEMORY.md")).mtimeMs).toBe(memoryMtime);
      expect(readFileSync(join(imported, "demo", "LOCAL.md"))).toEqual(Buffer.from(LOCAL_KEPT));
      expect(lstatSync(join(imported, "demo", "LOCAL.md")).mtimeMs).toBe(localMtime);
      const conflict = join(dataDir, FOLDER, "files", "projects", "proj-alpha", "memory", "LOCAL.md");
      expect(readFileSync(conflict)).toEqual(Buffer.from(LOCAL_SOURCE));
      expect(mode(conflict)).toBe(0o600);
      expect(readFileSync(join(imported, "demo-2", "NOTE.md"), "utf8")).toBe(BETA);
      expect(mode(join(imported, "demo-2", "NOTE.md"))).toBe(0o600);
      expect(readFileSync(join(imported, "-work-solo", "notes.md"), "utf8")).toBe(SOLO);
      expect(mode(join(imported, "-work-solo", "notes.md"))).toBe(0o600);
      expect(existsSync(join(imported, "wrong"))).toBe(false);
      expect(existsSync(join(imported, "-work-solo", "secret.md"))).toBe(false);

      expect(readFileSync(join(dataDir, "skills", "demo", "SKILL.md"), "utf8")).toBe(DEMO_WRITTEN);
      expect(readFileSync(join(dataDir, "skills", "demo", "extra.txt"), "utf8")).toBe("helper\n");
      expect(mode(join(dataDir, "skills", "demo", "SKILL.md"))).toBe(0o600);
      expect(mode(join(dataDir, "skills", "demo", "extra.txt"))).toBe(0o600);
      expect(existsSync(join(dataDir, "skills", "demo", "hook"))).toBe(false);
      expect(readFileSync(join(dataDir, "skills", "git-commit", "SKILL.md"), "utf8")).toBe(COMMAND_WRITTEN);
      expect(readFileSync(join(dataDir, "skills", "taken", "SKILL.md"), "utf8")).toBe(TAKEN_KEPT);
      expect(readFileSync(join(dataDir, "skills", "taken", "extra.txt"), "utf8")).toBe("keep extra\n");
      expect(lstatSync(join(dataDir, "skills", "taken", "SKILL.md")).mtimeMs).toBe(takenMtime);
      expect(readFileSync(join(dataDir, "skills", "same", "SKILL.md"), "utf8")).toBe(SAME);
      expect(lstatSync(join(dataDir, "skills", "same", "SKILL.md")).mtimeMs).toBe(sameMtime);
      expect(existsSync(join(dataDir, "skill-versions", "taken"))).toBe(false);
      expect(existsSync(join(dataDir, "skill-versions", "same"))).toBe(false);
      expect(readFileSync(join(dataDir, "skill-versions", "demo", "1.md"), "utf8")).toBe(DEMO_WRITTEN);
      expect(existsSync(join(dataDir, "skills", "copy"))).toBe(false);

      expect(sourceRows(db)).toEqual([
        { kind: "file", sourceId: "claude-code:dev-1:CLAUDE.md", rowId: "bots/bot-1/memory/imported/claude-code/CLAUDE.md" },
        {
          kind: "file",
          sourceId: "claude-code:dev-1:commands/git/commit.md",
          rowId: "skills/git-commit/SKILL.md",
        },
        {
          kind: "file",
          sourceId: "claude-code:dev-1:projects/-work-solo/memory/notes.md",
          rowId: "bots/bot-1/memory/imported/claude-code/-work-solo/notes.md",
        },
        {
          kind: "file",
          sourceId: "claude-code:dev-1:projects/proj-alpha/memory/LOCAL.md",
          rowId: `${FOLDER}/files/projects/proj-alpha/memory/LOCAL.md`,
        },
        {
          kind: "file",
          sourceId: "claude-code:dev-1:projects/proj-alpha/memory/MEMORY.md",
          rowId: "bots/bot-1/memory/imported/claude-code/demo/MEMORY.md",
        },
        {
          kind: "file",
          sourceId: "claude-code:dev-1:projects/proj-beta/memory/NOTE.md",
          rowId: "bots/bot-1/memory/imported/claude-code/demo-2/NOTE.md",
        },
        { kind: "file", sourceId: "claude-code:dev-1:skills/demo", rowId: "skills/demo/SKILL.md" },
        { kind: "file", sourceId: "claude-code:dev-1:skills/same", rowId: "skills/same/SKILL.md" },
        { kind: "file", sourceId: "claude-code:report", rowId: `${FOLDER}/report.md` },
      ]);
      expect(auditRows(db)).toEqual([
        "claude-code dev-1 sessions=0/0 messages=0/0 steps=0/0 memory files=4/6 skills=3/4",
      ]);
      expect(auditRows(db)[0]).not.toContain(home);
      expect(auditRows(db)[0]).not.toContain(TOKEN);
      expect(auditRows(db)[0]).not.toContain(SENTINEL);

      const sources = readTurnSources(dataDir, "bot-1");
      expect(sources.instructions).not.toContain(SENTINEL);
      expect(sources.facts).not.toContain(SENTINEL);
      expect(composeSystem(sources)).not.toContain(SENTINEL);
      expect(treeContains(dataDir, TOKEN)).toBe(false);
      expect(treeContains(dataDir, "fixture-token-value")).toBe(false);
      expect(treeContains(dataDir, "SYNCED-SENTINEL")).toBe(false);
      expect(treeContains(dataDir, "NESTED-SKIP")).toBe(false);
      expect(treeContains(dataDir, "/home/test/wrong")).toBe(false);
      expect(readFileSync(join(root, "CLAUDE.md"))).toEqual(sourceBefore);
      expect(lstatSync(join(root, "skills", "demo", "hook")).isSymbolicLink()).toBe(true);

      const claudeMtime = lstatSync(join(imported, "CLAUDE.md")).mtimeMs;
      const conflictMtime = lstatSync(conflict).mtimeMs;
      const demoMtime = lstatSync(join(dataDir, "skills", "demo", "SKILL.md")).mtimeMs;
      const reportMtime = lstatSync(join(dataDir, FOLDER, "report.md")).mtimeMs;
      const versionMtime = lstatSync(join(dataDir, "skill-versions", "demo", "1.md")).mtimeMs;
      const rows = sourceRows(db);
      const again = await runAgentImport(input(db, dataDir, root, false));
      expect(again.report).toBe(REPORT);
      expect(again.folder).toBe(FOLDER);
      expect(sourceRows(db)).toEqual(rows);
      expect(lstatSync(join(imported, "CLAUDE.md")).mtimeMs).toBe(claudeMtime);
      expect(lstatSync(join(imported, "demo", "MEMORY.md")).mtimeMs).toBe(memoryMtime);
      expect(lstatSync(join(imported, "demo", "LOCAL.md")).mtimeMs).toBe(localMtime);
      expect(lstatSync(conflict).mtimeMs).toBe(conflictMtime);
      expect(lstatSync(join(dataDir, "skills", "demo", "SKILL.md")).mtimeMs).toBe(demoMtime);
      expect(lstatSync(join(dataDir, FOLDER, "report.md")).mtimeMs).toBe(reportMtime);
      expect(lstatSync(join(dataDir, "skill-versions", "demo", "1.md")).mtimeMs).toBe(versionMtime);
      expect(auditRows(db)).toHaveLength(2);

      const botRoot = join(dataDir, "bots", "bot-1");
      const cache = join(botRoot, "artifacts", "cache", "old.bin");
      writeText(cache, "stale\n");
      const old = new Date("2020-01-01T00:00:00.000Z");
      utimesSync(cache, old, old);
      cleanBotFolder(botRoot, new Date(NOW));
      expect(existsSync(cache)).toBe(false);
      expect(readFileSync(join(imported, "CLAUDE.md"), "utf8")).toBe(CLAUDE);
    } finally {
      db.close();
    }
  });
});

function writeFixture(root: string, home: string): void {
  writeText(join(root, "CLAUDE.md"), CLAUDE);
  writeText(join(root, "projects", "proj-alpha", "aaa.jsonl"), session("2025-01-01T00:00:00.000Z", "/home/test/wrong"));
  writeText(
    join(root, "projects", "proj-alpha", "zzz.jsonl"),
    `${session("2026-01-02T00:00:00.000Z", "/home/test/demo")}${session("2026-01-03T00:00:00.000Z", null)}`,
  );
  writeText(join(root, "projects", "proj-alpha", "memory", "MEMORY.md"), ALPHA);
  writeText(join(root, "projects", "proj-alpha", "memory", "LOCAL.md"), LOCAL_SOURCE);
  writeText(join(root, "projects", "proj-alpha", "memory", "nested", "skip.md"), "NESTED-SKIP\n");
  writeText(join(root, "projects", "proj-beta", "session.jsonl"), session("2026-06-01T00:00:00.000Z", "/tmp/demo"));
  writeText(join(root, "projects", "proj-beta", "memory", "NOTE.md"), BETA);
  writeText(join(root, "projects", "-work-solo", "memory", "notes.md"), SOLO);
  writeText(join(root, "projects", "-work-solo", "memory", "secret.md"), `${TOKEN}\n`);
  writeText(join(root, "skills", "demo", "SKILL.md"), DEMO_SOURCE);
  writeText(join(root, "skills", "demo", "extra.txt"), "helper\n");
  writeText(join(home, "hook-target.txt"), `${TOKEN}\n`);
  symlinkSync(join(home, "hook-target.txt"), join(root, "skills", "demo", "hook"));
  writeText(join(root, "skills", "taken", "SKILL.md"), TAKEN_SOURCE);
  writeText(join(root, "skills", "same", "SKILL.md"), SAME);
  writeText(join(root, "skills", "synced", "copy", "SKILL.md"), "SYNCED-SENTINEL\n");
  writeText(join(root, "commands", "git", "commit.md"), COMMAND_SOURCE);
}

function session(time: string, cwd: string | null): string {
  const record = cwd === null ? { timestamp: time } : { timestamp: time, cwd };
  return `${JSON.stringify(record)}\n`;
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function input(db: DatabaseSync, dataDir: string, root: string, dryRun: boolean): RunAgentImportInput {
  return {
    db,
    dataDir,
    now: NOW,
    actor: "local",
    source: agentSource("claude-code"),
    deviceId: "dev-1",
    root,
    exportDir: null,
    dryRun,
    botId: "bot-1",
    emit() {
      return undefined;
    },
  };
}

function mode(path: string): number {
  return lstatSync(path).mode & 0o777;
}

function sourceRows(db: DatabaseSync): { kind: string; sourceId: string; rowId: string }[] {
  return db
    .prepare("SELECT kind, source_id, row_id FROM import_sources ORDER BY source_id")
    .all()
    .map((row) => ({
      kind: String(row.kind),
      sourceId: String(row.source_id),
      rowId: String(row.row_id),
    }));
}

function auditRows(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT target FROM audit WHERE action = 'import.run' ORDER BY id")
    .all()
    .map((row) => String(row.target));
}

function relativeFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        walk(absolute);
        continue;
      }
      found.push(relative(root, absolute).split(sep).join("/"));
    }
  };
  walk(root);
  found.sort();
  return found;
}

function treeContains(dir: string, needle: string): boolean {
  const bytes = Buffer.from(needle);
  const walk = (current: string): boolean => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) {
        if (walk(absolute)) return true;
        continue;
      }
      if (entry.isFile() && readFileSync(absolute).includes(bytes)) return true;
    }
    return false;
  };
  return walk(dir);
}
