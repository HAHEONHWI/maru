import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { migrate, openDatabase } from "../db/database.js";
import { MIGRATIONS } from "../db/schema.js";

const running: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("document rename migration", () => {
  it("reads and writes a document that was stored before the rename", async () => {
    const { home, dataDir } = tempHome();
    mkdirSync(dataDir, { recursive: true });
    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    try {
      migrate(
        db,
        MIGRATIONS.filter((migration) => migration.version < 36),
      );
      const doc = new Y.Doc();
      doc.getText("body").insert(0, "before rename");
      const ystate = Y.encodeStateAsUpdate(doc);
      doc.destroy();
      db.prepare(
        `INSERT INTO notes (
          id, kind, parent, position, title, body, props, "schema", views, ystate, update_seq, created, updated, updated_by
        ) VALUES (?, 'page', NULL, 'a0', ?, ?, '{}', NULL, NULL, ?, 0, ?, ?, 'local')`,
      ).run(
        "kept-1",
        "Kept title",
        "before rename",
        ystate,
        "2026-01-02T03:04:05.000Z",
        "2026-01-02T03:04:05.000Z",
      );
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      db.close();
    }

    const daemon = await startDaemon({
      dataDir,
      port: 0,
      home,
      platform: "linux",
      stderr: () => undefined,
    });
    running.push(daemon);
    const env = { MARU_HOME: dataDir };
    const cat = await run(["artifact", "cat", "kept-1"], { env, home });
    expect(cat.exitCode).toBe(0);
    expect(cat.stdout).toBe("before rename");
    const wrote = await run(["artifact", "write", "kept-1", "--body", "after rename"], { env, home });
    expect(wrote.exitCode).toBe(0);
    expect((await run(["artifact", "cat", "kept-1"], { env, home })).stdout).toBe("after rename");
  }, 30_000);
});
