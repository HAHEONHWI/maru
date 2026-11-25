import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asideFlag, macSettingsPath, readAside, writeAside } from "./mac-setting.js";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Aside device setting", () => {
  it("defaults to off and stores the choice next to desktop sessions", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "maru-mac-setting-"));
    directories.push(dataDir);
    expect(await readAside(dataDir)).toBe(false);
    await writeAside(dataDir, true);
    expect(await readAside(dataDir)).toBe(true);
    expect(statSync(macSettingsPath(dataDir)).mode & 0o777).toBe(0o600);
    expect(asideFlag("false")).toBe(false);
    expect(asideFlag("true")).toBe(true);
    expect(asideFlag("nope")).toBeNull();
  });
});
