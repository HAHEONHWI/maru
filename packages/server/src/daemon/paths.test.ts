import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaemonError } from "./errors.js";
import { assertDataDirAllowed, assertLoopbackHost, resolveDataDir } from "./paths.js";

describe("data directory", () => {
  it("uses MARU_HOME when it is set, and ~/.maru otherwise", () => {
    expect(resolveDataDir({ MARU_HOME: "relative/maru" }, "/home/user")).toMatch(/relative\/maru$/);
    expect(resolveDataDir({ MARU_HOME: "  " }, "/home/user")).toBe("/home/user/.maru");
    expect(resolveDataDir({}, "/home/user")).toBe("/home/user/.maru");
  });

  it("refuses the OpenClaw directory without creating it", () => {
    const home = "/tmp/maru-home-synthetic";
    expect(() => {
      assertDataDirAllowed(join(home, ".openclaw"), home);
    }).toThrow(DaemonError);
    expect(() => {
      assertDataDirAllowed(join(home, ".openclaw", "agents"), home);
    }).toThrow(/OpenClaw/);
    expect(() => {
      assertDataDirAllowed(join(home, ".openclaw-other"), home);
    }).not.toThrow();
  });
});

describe("loopback bind", () => {
  it("allows only the loopback literals", () => {
    expect(() => {
      assertLoopbackHost("127.0.0.1");
    }).not.toThrow();
    expect(() => {
      assertLoopbackHost("::1");
    }).not.toThrow();
    for (const host of ["0.0.0.0", "::", "localhost", "192.0.2.10"]) {
      expect(() => {
        assertLoopbackHost(host);
      }).toThrow(/loopback/);
    }
  });
});
