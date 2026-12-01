import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { mediaSize } from "./size.js";

afterEach(() => {
  removeTempDirs();
});

function open() {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  return db;
}

function add(db: ReturnType<typeof open>, id: string, size: number): void {
  db.prepare("INSERT INTO media (id, name, type, size, conversation_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)").run(
    id,
    "clip.mp4",
    "video/mp4",
    size,
    "2026-01-02T00:00:00.000Z",
  );
}

describe("mediaSize", () => {
  it("is zero with no media", () => {
    expect(mediaSize(open())).toEqual({ files: 0, bytes: 0 });
  });

  it("sums the size of every stored file past 4 GiB", () => {
    const db = open();
    add(db, "a".repeat(64), 3 * 1024 ** 3);
    add(db, "b".repeat(64), 2 * 1024 ** 3);
    add(db, "c".repeat(64), 0);
    expect(mediaSize(db)).toEqual({ files: 3, bytes: 5 * 1024 ** 3 });
  });
});
