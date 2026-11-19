import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { readBotFile, readTurnSources } from "./files.js";
import { readProfile, writeProfile } from "./profile.js";

const STALE = "2020-01-01T00:00:00.000Z";

afterEach(() => {
  removeTempHomes();
});

describe("shared profile", () => {
  it("writes a profile the next turn can read, and a repeated key does not replace it", async () => {
    const { dataDir } = tempHome();
    expect(await readProfile(dataDir)).toEqual({ text: "", modifiedAt: null });
    const written = await writeProfile(dataDir, { text: "Likes tea.", key: "k-1" });
    expect(written.text).toBe("Likes tea.");
    expect(await readProfile(dataDir)).toEqual(written);
    expect(readTurnSources(dataDir, "bot-1").profile).toBe("Likes tea.");
    const same = await writeProfile(dataDir, { text: "Likes tea.", key: "k-2", baseModifiedAt: STALE });
    expect(same).toEqual(written);
    await expect(writeProfile(dataDir, { text: "Other", key: "k-3", baseModifiedAt: STALE })).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await readProfile(dataDir)).text).toBe("Likes tea.");
    const replay = await writeProfile(dataDir, { text: "Changed", key: "k-1" });
    expect(replay).toEqual(written);
    await rm(join(dataDir, "profile.md"));
    await expect(writeProfile(dataDir, { text: "Changed", key: "k-1" })).rejects.toMatchObject({
      code: "not_found",
      message: "no profile",
    });
  });

  it("refuses a profile that leaves the data directory, and a bot path cannot create it", async () => {
    const { home, dataDir } = tempHome();
    await mkdir(dataDir);
    const outside = join(home, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "secret.md"), "secret");
    await symlink(join(outside, "secret.md"), join(dataDir, "profile.md"));
    await expect(readProfile(dataDir)).rejects.toMatchObject({ code: "forbidden" });
    await expect(writeProfile(dataDir, { text: "nope", key: "k-link" })).rejects.toMatchObject({ code: "forbidden" });
    expect(await readFile(join(outside, "secret.md"), "utf8")).toBe("secret");

    const fresh = tempHome();
    await expect(readBotFile(fresh.dataDir, "bot-1", "../profile.md")).rejects.toMatchObject({ code: "forbidden" });
    expect(existsSync(join(fresh.dataDir, "profile.md"))).toBe(false);
  });

  it("refuses a profile that is not text", async () => {
    const { dataDir } = tempHome();
    await expect(writeProfile(dataDir, { text: "a\0b", key: "k-nul" })).rejects.toMatchObject({ message: "not a text file" });
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, "profile.md"), Buffer.alloc(1_000_001, 0x61));
    await expect(readProfile(dataDir)).rejects.toMatchObject({ message: "file is too large" });
    await rm(join(dataDir, "profile.md"));
    await writeFile(join(dataDir, "profile.md"), Buffer.from([0x61, 0, 0x62]));
    await expect(readProfile(dataDir)).rejects.toMatchObject({ message: "not a text file" });
    await rm(join(dataDir, "profile.md"));
    await mkdir(join(dataDir, "profile.md"));
    await expect(readProfile(dataDir)).rejects.toMatchObject({ message: "not a file" });
    const empty = await writeProfile(tempHome().dataDir, { text: "", key: "k-empty" });
    expect(empty.text).toBe("");
    expect(empty.modifiedAt.length).toBeGreaterThan(0);
  });
});
