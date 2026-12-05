import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CUA_DRIVER_INSTALLER, CUA_DRIVER_PIN, pinnedRelease } from "./mac-pin.js";

describe("cua-driver pin", () => {
  it("reads the release from data.version and ignores the JSON envelope", () => {
    const pinned = pinnedRelease(JSON.stringify({ version: "2.6", data: { version: "0.62.1" } }));
    expect(pinned).toEqual({ release: "0.62.1", pinned: true });
    expect(pinnedRelease(JSON.stringify({ version: "2.6" }))).toEqual({ release: null, pinned: false });
  });

  it("accepts a plain line and refuses a different release", () => {
    expect(pinnedRelease(`cua-driver ${CUA_DRIVER_PIN}\n`).pinned).toBe(true);
    expect(pinnedRelease(JSON.stringify({ data: { version: "9.9.9" } }))).toEqual({ release: "9.9.9", pinned: false });
  });

  it("pins the installer files of the same release as the version, so a bump changes both", () => {
    expect(CUA_DRIVER_INSTALLER.version).toBe(CUA_DRIVER_PIN);
    expect(CUA_DRIVER_INSTALLER.baseUrl).toContain(`/cua-driver-rs-v${CUA_DRIVER_PIN}/`);
    expect(CUA_DRIVER_INSTALLER.files.map((file) => file.name)).toEqual(["install.sh", "_install-rust.sh", "_install-common.sh"]);
    for (const file of CUA_DRIVER_INSTALLER.files) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("bundles the same release in the desktop app, with one hash for exactly that release's archive", () => {
    const bundled = JSON.parse(readFileSync(new URL("../../../desktop/build/cua-driver.json", import.meta.url), "utf8")) as {
      version: string;
      sha256: Record<string, string>;
    };
    expect(bundled.version).toBe(CUA_DRIVER_PIN);
    expect(Object.keys(bundled.sha256)).toEqual([`cua-driver-rs-${CUA_DRIVER_PIN}-darwin-arm64.tar.gz`]);
    for (const hash of Object.values(bundled.sha256)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
