import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../../db/database.js";
import { DATABASE_FILENAME } from "../../daemon/paths.js";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import { agentSource } from "./registry.js";
import { runAgentImport, type RunAgentImportInput } from "./run.js";

const NOW = "2026-01-02T03:04:05.000Z";
const TOKEN = "token=fixture-token-value";
const FOLDER = "import/codex-2026-01-02";

const AGENTS = "codex instructions\n";
const MEMORY = "codex memory\n";
const NOTE = "rollout note\n";
const MINE = "---\nname: mine\ndescription: A mined skill.\n---\nMine body.\n";
const GENERATED = "---\nname: generated\ndescription: A generated skill.\n---\nGenerated body.\n";
const PROMPT = ["---", "description: Say hello", 'argument-hint: "[name]"', "---", "Hello $ARGUMENTS", ""].join("\n");
const PROMPT_WRITTEN = ["---", "name: hello", "description: Say hello", "---", "Hello $ARGUMENTS", ""].join("\n");

const REPORT = `| Kind | Source | Imported |
| --- | --- | --- |
| sessions | 0 | 0 |
| messages | 0 | 0 |
| steps | 0 | 0 |
| memory files | 4 | 3 |
| skills | 3 | 3 |

Skipped:
- secret memories/secret.md: withheld
`;

afterEach(() => {
  removeTempHomes();
});

describe("readCodex", () => {
  it("copies memories and skills, and skips system skills", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const root = join(home, "codex");
    writeFixture(root);
    const sourceBefore = readFileSync(join(root, "AGENTS.md"));
    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    migrate(db);
    try {
      const dry = await runAgentImport(input(db, dataDir, root, true));
      expect(dry.report).toBe(REPORT);
      expect(dry.folder).toBe(FOLDER);
      expect(existsSync(join(dataDir, "import"))).toBe(false);
      expect(existsSync(join(dataDir, "skills", "mine"))).toBe(false);

      const real = await runAgentImport(input(db, dataDir, root, false));
      expect(real.report).toBe(REPORT);
      expect(real.folder).toBe(FOLDER);
      expect(readFileSync(join(dataDir, FOLDER, "report.md"), "utf8")).toBe(REPORT);
      expect(mode(join(dataDir, FOLDER, "report.md"))).toBe(0o600);
      expect(existsSync(join(dataDir, FOLDER, "staging"))).toBe(false);
      expect(real.report).not.toContain(TOKEN);
      expect(real.report).not.toContain("fixture-token-value");

      const imported = join(dataDir, "bots", "bot-1", "memory", "imported", "codex");
      expect(relativeFiles(imported)).toEqual(["AGENTS.md", "memories/MEMORY.md", "memories/rollout_summaries/note.md"].sort());
      expect(readFileSync(join(imported, "AGENTS.md"))).toEqual(Buffer.from(AGENTS));
      expect(mode(join(imported, "AGENTS.md"))).toBe(0o600);
      expect(readFileSync(join(imported, "memories", "MEMORY.md"), "utf8")).toBe(MEMORY);
      expect(mode(join(imported, "memories", "MEMORY.md"))).toBe(0o600);
      expect(readFileSync(join(imported, "memories", "rollout_summaries", "note.md"), "utf8")).toBe(NOTE);
      expect(existsSync(join(imported, "memories", "memories"))).toBe(false);
      expect(existsSync(join(imported, "memories", "skills"))).toBe(false);
      expect(existsSync(join(imported, "memories", "secret.md"))).toBe(false);

      expect(readFileSync(join(dataDir, "skills", "mine", "SKILL.md"), "utf8")).toBe(MINE);
      expect(readFileSync(join(dataDir, "skills", "generated", "SKILL.md"), "utf8")).toBe(GENERATED);
      expect(readFileSync(join(dataDir, "skills", "hello", "SKILL.md"), "utf8")).toBe(PROMPT_WRITTEN);
      expect(readFileSync(join(dataDir, "skills", "hello", "SKILL.md"), "utf8")).not.toContain("argument-hint");
      expect(readFileSync(join(dataDir, "skills", "hello", "SKILL.md"), "utf8")).toContain("$ARGUMENTS");
      expect(existsSync(join(dataDir, "skills", "hidden"))).toBe(false);
      expect(existsSync(join(dataDir, "skills", "nested-nope"))).toBe(false);

      expect(sourceRows(db)).toEqual([
        { kind: "file", sourceId: "codex:dev-1:AGENTS.md", rowId: "bots/bot-1/memory/imported/codex/AGENTS.md" },
        {
          kind: "file",
          sourceId: "codex:dev-1:memories/MEMORY.md",
          rowId: "bots/bot-1/memory/imported/codex/memories/MEMORY.md",
        },
        {
          kind: "file",
          sourceId: "codex:dev-1:memories/rollout_summaries/note.md",
          rowId: "bots/bot-1/memory/imported/codex/memories/rollout_summaries/note.md",
        },
        { kind: "file", sourceId: "codex:dev-1:memories/skills/generated", rowId: "skills/generated/SKILL.md" },
        { kind: "file", sourceId: "codex:dev-1:prompts/hello.md", rowId: "skills/hello/SKILL.md" },
        { kind: "file", sourceId: "codex:dev-1:skills/mine", rowId: "skills/mine/SKILL.md" },
        { kind: "file", sourceId: "codex:report", rowId: `${FOLDER}/report.md` },
      ]);
      expect(treeContains(dataDir, TOKEN)).toBe(false);
      expect(treeContains(dataDir, "fixture-token-value")).toBe(false);
      expect(treeContains(dataDir, "SYSTEM-SKILL-SENTINEL")).toBe(false);
      expect(treeContains(dataDir, "NESTED-PROMPT")).toBe(false);
      expect(treeContains(dataDir, "PNG-SENTINEL")).toBe(false);
      expect(readFileSync(join(root, "AGENTS.md"))).toEqual(sourceBefore);

      const agentsMtime = lstatSync(join(imported, "AGENTS.md")).mtimeMs;
      const reportMtime = lstatSync(join(dataDir, FOLDER, "report.md")).mtimeMs;
      const rows = sourceRows(db);
      const again = await runAgentImport(input(db, dataDir, root, false));
      expect(again.report).toBe(REPORT);
      expect(sourceRows(db)).toEqual(rows);
      expect(lstatSync(join(imported, "AGENTS.md")).mtimeMs).toBe(agentsMtime);
      expect(lstatSync(join(dataDir, FOLDER, "report.md")).mtimeMs).toBe(reportMtime);
    } finally {
      db.close();
    }
  });
});

function writeFixture(root: string): void {
  writeText(join(root, "AGENTS.md"), AGENTS);
  writeText(join(root, "memories", "MEMORY.md"), MEMORY);
  writeText(join(root, "memories", "rollout_summaries", "note.md"), NOTE);
  writeText(join(root, "memories", "secret.md"), `${TOKEN}\n`);
  writeText(join(root, "memories", "pic.png"), "PNG-SENTINEL\n");
  writeText(join(root, "memories", "skills", "generated", "SKILL.md"), GENERATED);
  writeText(join(root, "skills", "mine", "SKILL.md"), MINE);
  writeText(join(root, "skills", ".system", "hidden", "SKILL.md"), "SYSTEM-SKILL-SENTINEL\n");
  writeText(join(root, "prompts", "hello.md"), PROMPT);
  writeText(join(root, "prompts", "nested", "nope.md"), "NESTED-PROMPT\n");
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
    source: agentSource("codex"),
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
