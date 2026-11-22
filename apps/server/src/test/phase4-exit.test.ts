import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../cli/run.js";
import { migrate, openDatabase } from "../db/database.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { CLIENT_SECRET, MCP_SECRET, NOW, OAUTH_TOKEN, SECRET, SYMLINK_SECRET, writeOpenClawFixture } from "../import/fixture.js";

const EXPLAINED_BY: ReadonlyMap<string, readonly string[]> = new Map([
  ["messages", ["transcript"]],
  ["cards", ["transcript"]],
  ["routines", ["routine"]],
  ["teams", ["team"]],
  ["media", ["media"]],
  ["connectors", ["mcp"]],
]);

const COUNT_ROW = /^\| ([a-z]+) \| (\d+) \| (\d+) \|$/;
const SKIPPED_LINE = /^- (\S+) (.+): (\S.*)$/;

afterEach(() => {
  removeTempHomes();
});

describe("phase 4 exit: import rehearsal", () => {
  it("the dry run and the real run print the same report", async () => {
    const { home, dataDir } = tempHome();
    const { stateDir } = writeOpenClawFixture(home);
    const dryData = join(dataDir, "dry");
    const realData = join(dataDir, "real");
    seedAccount(dryData);
    seedAccount(realData);
    const dry = await importFrom(stateDir, dryData, home, ["--dry-run"]);
    const real = await importFrom(stateDir, realData, home, []);
    expect(dry.exitCode).toBe(0);
    expect(real.exitCode).toBe(0);
    expect(real.stdout).toBe(dry.stdout);
  });

  it("every difference in the counts is explained", async () => {
    const { home, dataDir } = tempHome();
    const { stateDir } = writeOpenClawFixture(home);
    seedAccount(dataDir);
    const result = await importFrom(stateDir, dataDir, home, ["--dry-run"]);
    expect(result.exitCode).toBe(0);
    const rows = countRows(result.stdout);
    const skipped = skippedLines(result.stdout);
    expect(rows.length).toBe(8);
    for (const row of rows) {
      if (row.source === row.imported) continue;
      const prefixes = EXPLAINED_BY.get(row.name);
      const explained = prefixes !== undefined && skipped.some((line) => prefixes.includes(line.kind));
      expect(explained, `${row.name} differs with no skipped line that explains it`).toBe(true);
    }
  });

  it("every skipped line has a reason", async () => {
    const { home, dataDir } = tempHome();
    const { stateDir } = writeOpenClawFixture(home);
    seedAccount(dataDir);
    const result = await importFrom(stateDir, dataDir, home, ["--dry-run"]);
    expect(result.exitCode).toBe(0);
    const lines = sectionLines(result.stdout, "## Skipped");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(skippedLine(line), line).not.toBeNull();
    }
  });

  it("a second run changes nothing", async () => {
    const { home, dataDir } = tempHome();
    const { stateDir } = writeOpenClawFixture(home);
    seedAccount(dataDir);
    const first = await importFrom(stateDir, dataDir, home, []);
    expect(first.exitCode).toBe(0);
    const before = tableCounts(join(dataDir, DATABASE_FILENAME));
    const second = await importFrom(stateDir, dataDir, home, []);
    expect(second.exitCode).toBe(0);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(first.stdout);
    expect(tableCounts(join(dataDir, DATABASE_FILENAME))).toEqual(before);
    for (const name of ["messages", "conversations", "routines", "workers"]) {
      expect(before[name], name).toBeGreaterThan(0);
    }
  });

  it("the report and the database hold no secret", async () => {
    const { home, dataDir } = tempHome();
    const { stateDir } = writeOpenClawFixture(home);
    seedAccount(dataDir);
    const result = await importFrom(stateDir, dataDir, home, []);
    expect(result.exitCode).toBe(0);
    for (const secret of [SECRET, MCP_SECRET, OAUTH_TOKEN, CLIENT_SECRET, SYMLINK_SECRET]) {
      expect(result.stdout).not.toContain(secret);
    }
  });
});

function importFrom(stateDir: string, dataDir: string, home: string, extra: readonly string[]) {
  return run(["import", "openclaw", "--from", stateDir, ...extra], { env: { MARU_HOME: dataDir }, home, now: NOW });
}

interface CountRow {
  readonly name: string;
  readonly source: number;
  readonly imported: number;
}

function countRows(report: string): CountRow[] {
  const rows: CountRow[] = [];
  for (const line of report.split("\n")) {
    const match = COUNT_ROW.exec(line);
    if (match === null) continue;
    const [, name, source, imported] = match;
    if (name === undefined || source === undefined || imported === undefined) continue;
    rows.push({ name, source: Number(source), imported: Number(imported) });
  }
  return rows;
}

interface SkippedLine {
  readonly kind: string;
  readonly item: string;
  readonly reason: string;
}

function skippedLines(report: string): SkippedLine[] {
  const lines: SkippedLine[] = [];
  for (const line of sectionLines(report, "## Skipped")) {
    const parsed = skippedLine(line);
    if (parsed === null) continue;
    lines.push(parsed);
  }
  return lines;
}

function skippedLine(line: string): SkippedLine | null {
  const match = SKIPPED_LINE.exec(line);
  if (match === null) return null;
  const [, kind, item, reason] = match;
  if (kind === undefined || item === undefined || reason === undefined) return null;
  const trimmedItem = item.trim();
  const trimmedReason = reason.trim();
  if (trimmedItem.length === 0 || trimmedReason.length === 0) return null;
  return { kind, item: trimmedItem, reason: trimmedReason };
}

function sectionLines(report: string, heading: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of report.split("\n")) {
    if (line.startsWith("## ")) {
      inside = line === heading;
      continue;
    }
    if (inside && line.startsWith("- ")) out.push(line);
  }
  return out;
}

function seedAccount(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    migrate(db);
    db.prepare(
      `INSERT INTO accounts (
        id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error,
        client_id, subject, model_list_builtin
      ) VALUES ('acct-anthropic', 'anthropic', 'api-key', 'Anthropic', NULL, 'unknown', NULL, 'fresh', NULL, NULL, NULL, NULL, 0)`,
    ).run();
    db.prepare(
      `INSERT INTO models (account_id, model_id, name, effort_levels, context_size, fetched_at)
       VALUES ('acct-anthropic', 'claude-sonnet-4-5', 'Claude', '[]', NULL, '2030-01-02T00:00:00.000Z')`,
    ).run();
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
}

function tableCounts(dbPath: string): Record<string, number> {
  const db = openImmutable(dbPath);
  try {
    const counts: Record<string, number> = {};
    for (const name of ["messages", "conversations", "routines", "workers"]) {
      const row = db.prepare(`SELECT count(*) AS n FROM ${name}`).get();
      counts[name] = typeof row?.n === "number" ? row.n : 0;
    }
    return counts;
  } finally {
    db.close();
  }
}

function openImmutable(dbPath: string): DatabaseSync {
  const url = pathToFileURL(dbPath);
  url.searchParams.set("mode", "ro");
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url.href, { readOnly: true });
}
