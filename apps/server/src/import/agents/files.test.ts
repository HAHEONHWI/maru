import { lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import { planFileCopies, writePlannedCopies } from "./files.js";

const TOKEN = "token=fixture-token-value";
const FOLDER = "import/claude-code-2026-01-02";

afterEach(() => {
  removeTempHomes();
});

describe("planFileCopies", () => {
  it("copies text, withholds a secret, and leaves a different file in place", async () => {
    const { dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const same = "same bytes\n";
    const kept = "kept local\n";
    const samePath = join(dataDir, "bots", "bot-1", "memory", "imported", "claude-code", "notes", "same.txt");
    const keptPath = join(dataDir, "bots", "bot-1", "memory", "imported", "claude-code", "notes", "kept.txt");
    mkdirSync(dirname(samePath), { recursive: true });
    writeFileSync(samePath, same);
    writeFileSync(keptPath, kept);
    const sameMtime = lstatSync(samePath).mtimeMs;
    const keptMtime = lstatSync(keptPath).mtimeMs;

    const landing = planFileCopies({
      dataDir,
      botId: "bot-1",
      source: "claude-code",
      deviceId: "dev-1",
      folder: FOLDER,
      files: [
        { sourcePath: "notes/new.txt", relativePath: "notes/new.txt", bytes: Buffer.from("new text\n") },
        { sourcePath: "notes/same.txt", relativePath: "notes/same.txt", bytes: Buffer.from(same) },
        { sourcePath: "notes/kept.txt", relativePath: "notes/kept.txt", bytes: Buffer.from("from source\n") },
        { sourcePath: "notes/pic.png", relativePath: "notes/pic.png", bytes: Buffer.from("PNG-SENTINEL") },
        { sourcePath: "notes/secret.md", relativePath: "notes/secret.md", bytes: Buffer.from(`${TOKEN}\n`) },
      ],
    });

    expect(landing.source).toBe(5);
    expect(landing.imported).toBe(2);
    expect(landing.skipped).toEqual([
      { kind: "file", item: "notes/kept.txt", reason: "left in place" },
      { kind: "file", item: "notes/pic.png", reason: "not text" },
      { kind: "secret", item: "notes/secret.md", reason: "withheld" },
    ]);
    expect(landing.copies.map((copy) => copy.destination)).toEqual([
      `${FOLDER}/files/notes/kept.txt`,
      "bots/bot-1/memory/imported/claude-code/notes/new.txt",
    ]);
    expect(landing.records.map((record) => record.sourceId)).toEqual([
      "claude-code:dev-1:notes/kept.txt",
      "claude-code:dev-1:notes/new.txt",
      "claude-code:dev-1:notes/same.txt",
    ]);
    expect(landing.records[0]?.rowId).toBe(`${FOLDER}/files/notes/kept.txt`);
    const copied = landing.copies.map((copy) => copy.bytes.toString("latin1")).join("\n");
    expect(copied).not.toContain(TOKEN);
    expect(copied).not.toContain("PNG-SENTINEL");
    expect(JSON.stringify(landing.skipped)).not.toContain(TOKEN);
    expect(JSON.stringify(landing.records)).not.toContain(TOKEN);

    await writePlannedCopies(dataDir, landing.copies);
    const landed = join(dataDir, "bots", "bot-1", "memory", "imported", "claude-code", "notes", "new.txt");
    expect(readFileSync(landed)).toEqual(Buffer.from("new text\n"));
    expect(lstatSync(landed).mode & 0o777).toBe(0o600);
    expect(readFileSync(samePath)).toEqual(Buffer.from(same));
    expect(lstatSync(samePath).mtimeMs).toBe(sameMtime);
    expect(readFileSync(keptPath)).toEqual(Buffer.from(kept));
    expect(lstatSync(keptPath).mtimeMs).toBe(keptMtime);
    const conflict = join(dataDir, FOLDER, "files", "notes", "kept.txt");
    expect(readFileSync(conflict)).toEqual(Buffer.from("from source\n"));
    expect(lstatSync(conflict).mode & 0o777).toBe(0o600);
    expect(treeContains(dataDir, TOKEN)).toBe(false);
    expect(treeContains(dataDir, "PNG-SENTINEL")).toBe(false);
  });

  it("leaves a symlink destination in place and writes the new bytes beside the import", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const target = join(home, "outside.txt");
    writeFileSync(target, "target bytes\n");
    const link = join(dataDir, "bots", "bot-1", "memory", "imported", "claude-code", "notes", "link.txt");
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);

    const landing = planFileCopies({
      dataDir,
      botId: "bot-1",
      source: "claude-code",
      deviceId: "dev-1",
      folder: FOLDER,
      files: [{ sourcePath: "notes/link.txt", relativePath: "notes/link.txt", bytes: Buffer.from("from source\n") }],
    });
    expect(landing.imported).toBe(0);
    expect(landing.skipped).toEqual([{ kind: "file", item: "notes/link.txt", reason: "left in place" }]);

    await writePlannedCopies(dataDir, landing.copies);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("target bytes\n");
    expect(readFileSync(join(dataDir, FOLDER, "files", "notes", "link.txt"), "utf8")).toBe("from source\n");
  });
});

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
