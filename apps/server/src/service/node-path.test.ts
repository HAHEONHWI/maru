import { describe, expect, it } from "vitest";
import { stableNodePath, type RealPath } from "./node-path.js";

const CELLAR = "/opt/homebrew/Cellar/node@24/24.19.0/bin/node";
const OPT = "/opt/homebrew/opt/node@24/bin/node";

function fakeFs(links: Record<string, string>): RealPath {
  return (path) => Promise.resolve(links[path]);
}

describe("stableNodePath", () => {
  it("prefers the Homebrew opt link when it resolves to the running binary", async () => {
    const fs = fakeFs({
      [CELLAR]: CELLAR,
      [OPT]: CELLAR,
      "/opt/homebrew/bin/node": CELLAR,
    });
    expect(await stableNodePath(CELLAR, "/opt/homebrew/bin:/usr/bin", fs)).toBe(OPT);
  });

  it("falls back to a node on PATH that resolves to the running binary", async () => {
    const fs = fakeFs({ [CELLAR]: CELLAR, "/usr/local/bin/node": CELLAR });
    expect(await stableNodePath(CELLAR, "/usr/bin:/usr/local/bin", fs)).toBe("/usr/local/bin/node");
  });

  it("ignores an opt link or PATH entry that points at another version", async () => {
    const other = "/opt/homebrew/Cellar/node@24/24.20.0/bin/node";
    const fs = fakeFs({
      [CELLAR]: CELLAR,
      [OPT]: other,
      "/opt/homebrew/bin/node": other,
    });
    expect(await stableNodePath(CELLAR, "/opt/homebrew/bin", fs)).toBe(CELLAR);
  });

  it("keeps execPath when a version-manager shim is not the same binary", async () => {
    const exec = "/home/test/.local/share/node/24.19.0/bin/node";
    const fs = fakeFs({
      [exec]: exec,
      "/home/test/.shims/node": "/home/test/.shims/node",
    });
    expect(await stableNodePath(exec, "/home/test/.shims", fs)).toBe(exec);
  });

  it("uses a shim on PATH when it links to the same binary", async () => {
    const exec = "/home/test/.local/share/node/24.19.0/bin/node";
    const fs = fakeFs({ [exec]: exec, "/home/test/.shims/node": exec });
    expect(await stableNodePath(exec, "/home/test/.shims", fs)).toBe("/home/test/.shims/node");
  });

  it("skips relative and versioned Cellar PATH entries", async () => {
    const fs = fakeFs({ [CELLAR]: CELLAR, "bin/node": CELLAR });
    expect(await stableNodePath(CELLAR, "bin::/opt/homebrew/Cellar/node@24/24.19.0/bin", fs)).toBe(CELLAR);
  });

  it("keeps execPath when it cannot be resolved or PATH is unset", async () => {
    expect(await stableNodePath(CELLAR, "/opt/homebrew/bin", fakeFs({ [OPT]: CELLAR }))).toBe(CELLAR);
    expect(await stableNodePath("/usr/bin/node", undefined, fakeFs({ "/usr/bin/node": "/usr/bin/node" }))).toBe(
      "/usr/bin/node",
    );
  });
});
