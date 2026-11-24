import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../cli/run.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";

const running: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

function localClock(msAhead: number): string {
  const target = new Date(Date.now() + msAhead);
  const hour = String(target.getHours()).padStart(2, "0");
  const minute = String(target.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

describe("maru backup schedule", () => {
  it("runs about a minute ahead and reports the document seq", async () => {
    const { home, dataDir } = tempHome();
    const folder = join(home, "backups");
    mkdirSync(folder);
    const env = { MARU_HOME: dataDir };
    const daemon = await startDaemon({
      dataDir,
      home,
      port: 0,
      platform: "linux",
      stderr: () => undefined,
      deviceOf: (path) => Promise.resolve(path === folder ? 2 : 1),
    });
    running.push(daemon);

    const created = await run(["artifact", "new", "--title", "Page"], { env, home, platform: "linux" });
    expect(created.exitCode).toBe(0);
    const id = /^created (\S+)\n$/.exec(created.stdout)?.[1];
    if (id === undefined) throw new Error("document was not created");
    const wrote = await run(["artifact", "write", id, "--body", "hello"], { env, home, platform: "linux" });
    expect(wrote.exitCode).toBe(0);

    const at = localClock(75_000);
    const scheduled = await run(["backup", "schedule", "--folder", folder, "--at", at, "--keep", "2"], {
      env,
      home,
      platform: "linux",
    });
    expect(scheduled.exitCode).toBe(0);
    expect(scheduled.stdout).toContain("same disk: no");

    let status = "";
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      const printed = await run(["backup", "status"], { env, home, platform: "linux" });
      expect(printed.exitCode).toBe(0);
      status = printed.stdout;
      if (/document seq: [1-9]\d*/.test(status)) break;
      await new Promise((resolve) => {
        setTimeout(resolve, 2_000);
      });
    }
    expect(status).toMatch(/document seq: [1-9]\d*/);
    expect(status).toContain(folder);
    const runLine = /^run: (\S+)$/m.exec(status)?.[1];
    const clock = /^(\d{2}):(\d{2})$/.exec(at);
    const hour = clock?.[1];
    const minute = clock?.[2];
    if (runLine === undefined || hour === undefined || minute === undefined) throw new Error(status);
    const slot = new Date();
    slot.setHours(Number(hour), Number(minute), 0, 0);
    expect(Date.parse(runLine)).toBeGreaterThanOrEqual(slot.getTime() - 2_000);
  }, 180_000);
});
