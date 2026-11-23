import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { deviceIdFor } from "./device-ref.js";
import { run } from "./run.js";

const NOW = "2026-01-02T03:04:05.000Z";
const running: RunningDaemon[] = [];
const extra: DatabaseSync[] = [];

afterEach(async () => {
  for (const db of extra.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("deviceIdFor", () => {
  it("keeps an id, turns a name into its device's id, and refuses a name two devices share", async () => {
    const { home, dataDir } = tempHome();
    const daemon = await startDaemon({ dataDir, home, port: 0, platform: "linux", stderr: () => undefined });
    running.push(daemon);
    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    extra.push(db);
    const add = (id: string, name: string, alias: string): void => {
      db.prepare("INSERT INTO devices (id, name, kind, public_key, ssh_alias, paired_at) VALUES (?, ?, 'ssh', NULL, ?, ?)").run(id, name, alias, NOW);
    };
    add("dev-build", "Build box", "host-a");
    add("dev-one", "Twin", "host-b");
    add("dev-two", "twin", "host-c");
    const env = { MARU_HOME: dataDir };

    expect(await deviceIdFor(daemon.socketPath, env, "dev-build")).toBe("dev-build");
    expect(await deviceIdFor(daemon.socketPath, env, "build box")).toBe("dev-build");
    expect(await deviceIdFor(daemon.socketPath, env, "nowhere")).toBe("nowhere");
    db.prepare("UPDATE devices SET name = 'Desk' WHERE kind = 'primary'").run();
    const primary = db.prepare("SELECT id FROM devices WHERE kind = 'primary'").get();
    expect(await deviceIdFor(daemon.socketPath, env, "Primary")).toBe(primary?.["id"]);
    await expect(deviceIdFor(daemon.socketPath, env, "Twin")).rejects.toThrow("more than one device is named Twin");

    const listed = await run(["agent", "ls", "--device", "Build box"], { env, home, platform: "linux" });
    expect(listed).toEqual({ exitCode: 0, stdout: "no agents\n", stderr: "" });
  });
});
