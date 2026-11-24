import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import type { CommandRunner } from "../secrets/command.js";
import { arriveStage, STAGE_KEY } from "./arrival.js";
import { holding, prepareArrival, probeTarget } from "./target.js";

afterEach(() => {
  removeTempHomes();
});

const run: CommandRunner = (command) =>
  Promise.resolve({
    status: 0,
    stdout: Buffer.from(command === "tmux" ? "tmux 3.3a\n" : ""),
    stderr: Buffer.alloc(0),
  });

describe("the target of a move", () => {
  it("reports itself without writing anything", async () => {
    const { dataDir } = tempHome();
    const facts = await probeTarget({ dataDir, platform: "linux", run });
    expect(facts).toMatchObject({
      platform: "linux",
      tmux: "3.3a",
      sealing: "systemd",
      holds: "nothing",
    });
    expect(facts.freeBytes).toBeGreaterThan(0);
    expect(readdirSync(join(dataDir, ".."))).toEqual([]);
  });

  it("names no unattended sealing when the user manager or the platform has none", async () => {
    const { dataDir } = tempHome();
    const down: CommandRunner = () =>
      Promise.resolve({
        status: 1,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
      });
    expect(
      (await probeTarget({ dataDir, platform: "linux", run: down })).sealing,
    ).toBe("none");
    expect(
      (await probeTarget({ dataDir, platform: "freebsd", run })).sealing,
    ).toBe("none");
    expect(
      (await probeTarget({ dataDir, platform: "darwin", run })).sealing,
    ).toBe("keychain");
  });

  it("ends a second prepare with one stage and one new key", async () => {
    const { dataDir } = tempHome();
    const first = await prepareArrival({ dataDir, platform: "linux", run });
    const second = await prepareArrival({ dataDir, platform: "linux", run });
    const stage = arriveStage(dataDir);
    expect(second.publicKey).not.toBe(first.publicKey);
    expect(readdirSync(stage)).toEqual([STAGE_KEY]);
    expect(statSync(stage).mode & 0o777).toBe(0o700);
    expect(statSync(join(stage, STAGE_KEY)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(stage, STAGE_KEY), "utf8")).toContain(
      "PRIVATE KEY",
    );
  });

  it("tells a joined or an empty data directory from one that holds data", () => {
    const { dataDir } = tempHome();
    mkdirSync(dataDir);
    expect(holding(dataDir)).toBe("empty");
    writeFileSync(join(dataDir, "join.json"), "{}");
    expect(holding(dataDir)).toBe("joined");
  });
});
