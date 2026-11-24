import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import {
  collectSkillFiles,
  commandMarkdown,
  commandRequests,
  commandSkillName,
  folderRequests,
  planSkills,
  skillMarkdown,
  writePlannedSkills,
} from "./skills.js";

const TOKEN = "token=fixture-token-value";
const SKILL_MAX_BYTES = 2 * 1024 * 1024;

afterEach(() => {
  removeTempHomes();
});

describe("command and skill markdown", () => {
  it("keeps only name and description, and leaves placeholders in the body", () => {
    const raw = [
      "---",
      "description: Commit the index",
      'argument-hint: "[message]"',
      "allowed-tools: Bash(git)",
      "model: opus-fixture",
      "---",
      "Use $ARGUMENTS then $1.",
      "",
    ].join("\n");
    const written = commandMarkdown(raw, "git-commit");
    expect(written).toBe(["---", "name: git-commit", "description: Commit the index", "---", "Use $ARGUMENTS then $1.", ""].join("\n"));
    expect(written).not.toContain("argument-hint");
    expect(written).not.toContain("allowed-tools");
    expect(written).not.toContain("opus-fixture");
    expect(written).not.toContain("Bash(git)");
  });

  it("clips a missing description to 200 characters and keeps a long one", () => {
    const long = "c".repeat(250);
    const clipped = commandMarkdown(`---\nargument-hint: "[x]"\n---\n${long}\nkept\n`, "clipped");
    expect(clipped).toBe(`---\nname: clipped\ndescription: ${"c".repeat(200)}\n---\n${long}\nkept\n`);
    const provided = "d".repeat(250);
    const kept = commandMarkdown(`---\ndescription: ${provided}\nmodel: opus-fixture\n---\nBody $1\n`, "kept");
    expect(kept).toBe(`---\nname: kept\ndescription: ${provided}\n---\nBody $1\n`);
  });

  it("rewrites a front-matter name to the slug and leaves a matching name untouched", () => {
    const raw = "---\nname: Demo Skill\ndescription: A demo skill.\n---\nDo the demo.\n";
    expect(skillMarkdown(raw, "demo")).toBe("---\nname: demo\ndescription: A demo skill.\n---\nDo the demo.\n");
    const same = "---\nname: demo\n---\nSame.\n";
    expect(skillMarkdown(same, "demo")).toBe(same);
  });

  it("slugs nested command folders", () => {
    expect(commandSkillName("commands/git/commit.md")).toBe("git-commit");
    expect(commandSkillName("commands/git/extra/commit.md")).toBe("git-extra-commit");
    expect(commandSkillName("prompts/hello.md")).toBe("hello");
  });
});

describe("planSkills", () => {
  it("imports a command as a skill and drops the extra front-matter keys", () => {
    const { dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const raw = [
      "---",
      "description: Commit the index",
      'argument-hint: "[message]"',
      "allowed-tools: Bash(git)",
      "model: opus-fixture",
      "---",
      "Use $ARGUMENTS then $1.",
      "",
    ].join("\n");
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "command", sourcePath: "commands/git/commit.md", name: "git-commit", bytes: Buffer.from(raw) }],
    });
    expect(landing.source).toBe(1);
    expect(landing.imported).toBe(1);
    expect(landing.writes[0]?.content).toBe(
      ["---", "name: git-commit", "description: Commit the index", "---", "Use $ARGUMENTS then $1.", ""].join("\n"),
    );
    expect(landing.writes[0]?.files).toEqual([]);
    expect(landing.records).toEqual([
      { kind: "file", sourceId: "claude-code:dev-1:commands/git/commit.md", rowId: "skills/git-commit/SKILL.md" },
    ]);
    writePlannedSkills(dataDir, landing.writes);
    const written = readFileSync(join(dataDir, "skills", "git-commit", "SKILL.md"), "utf8");
    expect(written).toBe(landing.writes[0]?.content);
    expect(written).not.toContain("argument-hint");
    expect(written).toContain("$ARGUMENTS");
    expect(written).toContain("$1");
  });

  it("copies regular files, skips a symlink, and withholds a secret extra", () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const dir = join(home, "skills", "demo");
    mkdirSync(join(dir, "notes"), { recursive: true });
    const skill = "---\nname: demo\ndescription: A demo skill.\n---\nDo the demo.\n";
    writeFileSync(join(dir, "SKILL.md"), skill);
    writeFileSync(join(dir, "extra.txt"), "helper\n");
    writeFileSync(join(dir, "notes", "inside.txt"), "inside\n");
    writeFileSync(join(dir, "notes", "secret.txt"), `${TOKEN}\n`);
    const outside = join(home, "hook-target.txt");
    writeFileSync(outside, `${TOKEN}\n`);
    symlinkSync(outside, join(dir, "hook"));
    const linkedDir = join(home, "linked-dir");
    mkdirSync(linkedDir, { recursive: true });
    writeFileSync(join(linkedDir, "hidden.txt"), `${TOKEN}\n`);
    symlinkSync(linkedDir, join(dir, "linked"));

    const collected = collectSkillFiles(dir);
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;
    expect(collected.files.map((file) => file.path).sort()).toEqual(
      ["SKILL.md", "extra.txt", "notes/inside.txt", "notes/secret.txt"].sort(),
    );
    const blob = Buffer.concat(collected.files.filter((file) => file.path !== "notes/secret.txt").map((file) => file.bytes));
    expect(blob.includes(Buffer.from(TOKEN))).toBe(false);

    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/demo", name: "demo", directory: dir }],
    });
    expect(landing.imported).toBe(1);
    expect(landing.skipped).toEqual([{ kind: "secret", item: "skills/demo/notes/secret.txt", reason: "withheld" }]);
    expect(landing.writes[0]?.files.map((file) => file.path).sort()).toEqual(["extra.txt", "notes/inside.txt"].sort());
    expect(planText(landing)).not.toContain(TOKEN);
    writePlannedSkills(dataDir, landing.writes);
    expect(readFileSync(join(dataDir, "skills", "demo", "extra.txt"), "utf8")).toBe("helper\n");
    expect(readFileSync(join(dataDir, "skills", "demo", "notes", "inside.txt"), "utf8")).toBe("inside\n");
    expect(readdirSync(join(dataDir, "skills", "demo"))).not.toContain("hook");
    expect(readdirSync(join(dataDir, "skills", "demo"))).not.toContain("linked");
    expect(treeContains(dataDir, TOKEN)).toBe(false);
  });

  it("withholds a skill whose SKILL.md holds a secret", () => {
    const { home, dataDir } = tempHome();
    const dir = join(home, "skills", "leaky");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: leaky\n---\n${TOKEN}\n`);
    writeFileSync(join(dir, "extra.txt"), "safe\n");
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/leaky", name: "leaky", directory: dir }],
    });
    expect(landing.imported).toBe(0);
    expect(landing.writes).toEqual([]);
    expect(landing.records).toEqual([]);
    expect(landing.skipped).toEqual([{ kind: "secret", item: "skills/leaky/SKILL.md", reason: "withheld" }]);
    expect(planText(landing)).not.toContain(TOKEN);
    writePlannedSkills(dataDir, landing.writes);
    expect(treeContains(join(home, "maru"), TOKEN)).toBe(false);
  });

  it("reports exists and leaves a different skill unchanged", () => {
    const { home, dataDir } = tempHome();
    const kept = "---\nname: taken\ndescription: Already here.\n---\nKept body.\n";
    const dest = join(dataDir, "skills", "taken", "SKILL.md");
    mkdirSync(join(dataDir, "skills", "taken"), { recursive: true });
    writeFileSync(dest, kept);
    writeFileSync(join(dataDir, "skills", "taken", "extra.txt"), "keep extra\n");
    const mtime = lstatSync(dest).mtimeMs;
    const dir = join(home, "taken");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: taken\ndescription: From the source.\n---\nSource body.\n");

    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/taken", name: "taken", directory: dir }],
    });
    expect(landing.imported).toBe(0);
    expect(landing.writes).toEqual([]);
    expect(landing.records).toEqual([]);
    expect(landing.skipped).toEqual([{ kind: "skill", item: "taken", reason: "exists" }]);
    writePlannedSkills(dataDir, landing.writes);
    expect(readFileSync(dest, "utf8")).toBe(kept);
    expect(lstatSync(dest).mtimeMs).toBe(mtime);
    expect(readFileSync(join(dataDir, "skills", "taken", "extra.txt"), "utf8")).toBe("keep extra\n");
    expect(existsSync(join(dataDir, "skill-versions", "taken"))).toBe(false);
  });

  it("treats the same SKILL.md hash as done and does not write a version", () => {
    const { home, dataDir } = tempHome();
    const body = "---\nname: same\ndescription: Already imported.\n---\nSame body.\n";
    const dest = join(dataDir, "skills", "same", "SKILL.md");
    mkdirSync(join(dataDir, "skills", "same"), { recursive: true });
    writeFileSync(dest, body);
    const mtime = lstatSync(dest).mtimeMs;
    const dir = join(home, "same");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), body);
    writeFileSync(join(dir, "extra.txt"), "new extra\n");

    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/same", name: "same", directory: dir }],
    });
    expect(landing.imported).toBe(1);
    expect(landing.writes).toEqual([]);
    expect(landing.records).toEqual([{ kind: "file", sourceId: "claude-code:dev-1:skills/same", rowId: "skills/same/SKILL.md" }]);
    writePlannedSkills(dataDir, landing.writes);
    expect(readFileSync(dest, "utf8")).toBe(body);
    expect(lstatSync(dest).mtimeMs).toBe(mtime);
    expect(readdirSync(join(dataDir, "skills", "same"))).toEqual(["SKILL.md"]);
    expect(existsSync(join(dataDir, "skill-versions", "same"))).toBe(false);
  });

  it("reports exists when the skill folder is a symlink and does not follow it", () => {
    const { home, dataDir } = tempHome();
    const real = join(home, "real");
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, "SKILL.md"), "---\nname: taken\n---\nKept.\n");
    mkdirSync(join(dataDir, "skills"), { recursive: true });
    symlinkSync(real, join(dataDir, "skills", "taken"));
    const dir = join(home, "source");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: taken\n---\nOther.\n");
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/taken", name: "taken", directory: dir }],
    });
    expect(landing.writes).toEqual([]);
    expect(landing.skipped).toEqual([{ kind: "skill", item: "taken", reason: "exists" }]);
    writePlannedSkills(dataDir, landing.writes);
    expect(lstatSync(join(dataDir, "skills", "taken")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(real, "SKILL.md"), "utf8")).toBe("---\nname: taken\n---\nKept.\n");
  });

  it("imports the first of two slugs and skips a different second copy", () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const first = join(home, "red_car");
    const second = join(home, "red-car");
    mkdirSync(first, { recursive: true });
    mkdirSync(second, { recursive: true });
    writeFileSync(join(first, "SKILL.md"), "---\nname: red-car\n---\nFirst.\n");
    writeFileSync(join(second, "SKILL.md"), "---\nname: red-car\n---\nSecond.\n");
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [
        { kind: "folder", sourcePath: "b/red-car", name: "red-car", directory: second },
        { kind: "folder", sourcePath: "a/red_car", name: "red_car", directory: first },
      ],
    });
    expect(landing.source).toBe(2);
    expect(landing.imported).toBe(1);
    expect(landing.writes.map((write) => write.content)).toEqual(["---\nname: red-car\n---\nFirst.\n"]);
    expect(landing.records.map((record) => record.sourceId)).toEqual(["claude-code:dev-1:a/red_car"]);
    expect(landing.skipped).toEqual([{ kind: "skill", item: "red-car", reason: "exists" }]);
  });

  it("counts a second identical slug as done without another row", () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const body = "---\nname: red-car\n---\nSame.\n";
    const first = join(home, "red_car");
    const second = join(home, "red-car");
    mkdirSync(first, { recursive: true });
    mkdirSync(second, { recursive: true });
    writeFileSync(join(first, "SKILL.md"), body);
    writeFileSync(join(second, "SKILL.md"), body);
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [
        { kind: "folder", sourcePath: "b/red-car", name: "red-car", directory: second },
        { kind: "folder", sourcePath: "a/red_car", name: "red_car", directory: first },
      ],
    });
    expect(landing.imported).toBe(2);
    expect(landing.writes).toHaveLength(1);
    expect(landing.records).toHaveLength(1);
    expect(landing.skipped).toEqual([]);
  });

  it("rejects a name that is not a slug", () => {
    const { dataDir } = tempHome();
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [
        { kind: "command", sourcePath: "commands/long.md", name: "a".repeat(33), bytes: Buffer.from("hello\n") },
        { kind: "command", sourcePath: "commands/bad.md", name: "???", bytes: Buffer.from("hello\n") },
      ],
    });
    expect(landing.imported).toBe(0);
    expect(landing.skipped).toEqual([
      { kind: "skill", item: "???", reason: "name" },
      { kind: "skill", item: "a".repeat(33), reason: "name" },
    ]);
  });

  it("skips a skill that is over 200 files or 2 MB", () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const okDir = join(home, "bulk-ok");
    fillSkill(okDir, 199);
    const overDir = join(home, "bulk-over");
    fillSkill(overDir, 200);
    const hugeDir = join(home, "huge");
    mkdirSync(hugeDir, { recursive: true });
    writeFileSync(join(hugeDir, "SKILL.md"), "---\nname: huge\n---\nBody.\n");
    writeFileSync(join(hugeDir, "big.bin"), Buffer.alloc(SKILL_MAX_BYTES + 1, 0x61));

    const ok = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/bulk-ok", name: "bulk-ok", directory: okDir }],
    });
    expect(ok.imported).toBe(1);
    expect(ok.writes[0]?.files).toHaveLength(199);
    writePlannedSkills(dataDir, ok.writes);
    expect(readdirSync(join(dataDir, "skills", "bulk-ok"))).toHaveLength(200);

    const over = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/bulk-over", name: "bulk-over", directory: overDir }],
    });
    expect(over.imported).toBe(0);
    expect(over.writes).toEqual([]);
    expect(over.skipped).toEqual([{ kind: "skill", item: "bulk-over", reason: "too large" }]);

    const huge = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/huge", name: "huge", directory: hugeDir }],
    });
    expect(huge.skipped).toEqual([{ kind: "skill", item: "huge", reason: "too large" }]);
    expect(huge.writes).toEqual([]);
  });

  it("skips a SKILL.md that is not text", () => {
    const { home, dataDir } = tempHome();
    const dir = join(home, "binary");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), Buffer.from([0xff, 0xfe, 0xfd]));
    const landing = planSkills({
      dataDir,
      source: "claude-code",
      deviceId: "dev-1",
      requests: [{ kind: "folder", sourcePath: "skills/binary", name: "binary", directory: dir }],
    });
    expect(landing.skipped).toEqual([{ kind: "file", item: "skills/binary/SKILL.md", reason: "not text" }]);
    expect(landing.imported).toBe(0);
  });

  it("lists skill folders and command files, skipping symlinks and excluded names", () => {
    const { home } = tempHome();
    const root = join(home, "claude");
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), "---\nname: demo\n---\nBody.\n");
    mkdirSync(join(root, "skills", "synced", "copy"), { recursive: true });
    writeFileSync(join(root, "skills", "synced", "copy", "SKILL.md"), "synced\n");
    mkdirSync(join(root, "skills", "empty"), { recursive: true });
    symlinkSync(join(root, "skills", "demo"), join(root, "skills", "linked"));
    mkdirSync(join(root, "commands", "git"), { recursive: true });
    writeFileSync(join(root, "commands", "git", "commit.md"), "commit\n");
    writeFileSync(join(root, "commands", "top.md"), "top\n");
    symlinkSync(join(root, "commands", "top.md"), join(root, "commands", "link.md"));

    expect(folderRequests(root, "skills", new Set(["synced"])).map((request) => request.name)).toEqual(["demo"]);
    expect(commandRequests(root, "commands", true).map((request) => request.sourcePath)).toEqual([
      "commands/git/commit.md",
      "commands/top.md",
    ]);
    expect(commandRequests(root, "commands", false).map((request) => request.sourcePath)).toEqual(["commands/top.md"]);
  });
});

function fillSkill(dir: string, extraCount: number): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: bulk\ndescription: Bulk.\n---\nBody.\n");
  for (let index = 0; index < extraCount; index += 1) {
    writeFileSync(join(dir, `f-${String(index)}.txt`), "x\n");
  }
}

function planText(landing: {
  readonly skipped: readonly object[];
  readonly records: readonly object[];
  readonly writes: readonly { readonly content: string; readonly files: readonly { readonly bytes: Buffer }[] }[];
}): string {
  const parts = [JSON.stringify(landing.skipped), JSON.stringify(landing.records)];
  for (const write of landing.writes) {
    parts.push(write.content);
    for (const file of write.files) parts.push(file.bytes.toString("latin1"));
  }
  return parts.join("\n");
}

function treeContains(dir: string, needle: string): boolean {
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  const bytes = Buffer.from(needle);
  for (const entry of names) {
    if (entry.isSymbolicLink()) continue;
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (treeContains(absolute, needle)) return true;
      continue;
    }
    if (entry.isFile() && readFileSync(absolute).includes(bytes)) return true;
  }
  return false;
}
