import { mkdtemp, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "./cli.js";
import { syntheticExport } from "./fixture.test-util.js";

let root: string;
let input: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memory-import-"));
  input = join(root, "export");
  await mkdir(input);
  for (const [name, body] of Object.entries(syntheticExport())) {
    await writeFile(join(input, name), JSON.stringify(body));
  }
  vi.stubEnv("HOME", join(root, "home"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out[join(e.parentPath, e.name).slice(dir.length)] = await readFile(join(e.parentPath, e.name), "utf8");
  }
  return out;
}

describe("maru-memory-import CLI", () => {
  it("writes owner-only output and converges on rerun", async () => {
    const out = join(root, "import");
    const counts = await run([input, "--out", out]);
    expect(counts.routines).toBe(6);
    expect((await stat(out)).mode & 0o777).toBe(0o700);
    expect((await stat(join(out, "USER.md"))).mode & 0o777).toBe(0o600);
    const first = await snapshot(out);
    expect(Object.keys(first).sort()).toEqual(
      [
        "/.maru-memory-import",
        "/USER.md",
        "/agents/alpha/MEMORY.md",
        "/agents/alpha/memory/2030-01-03.md",
        "/agents/alpha/memory/2030-01-05.md",
        "/agents/alpha/memory/2030-01-10.md",
        "/agents/agent-4/MEMORY.md",
        "/agents/beta/MEMORY.md",
        "/redactions.md",
        "/skills-and-routines.md",
        "/summary.json",
      ].sort(),
    );
    await writeFile(join(out, "stale.md"), "old");
    await run([input, `--out=${out}`]);
    expect(await snapshot(out)).toEqual(first);
  });

  it("refuses to write inside ~/.openclaw, also through a symlink", async () => {
    await expect(run([input, "--out", join(root, "home", ".openclaw", "workspace")])).rejects.toThrow(/refusing to write inside/);
    await mkdir(join(root, "home", ".openclaw"), { recursive: true });
    await symlink(join(root, "home", ".openclaw"), join(root, "innocent"));
    await expect(run([input, "--out", join(root, "innocent", "import")])).rejects.toThrow(/refusing to write inside/);
  });

  it("refuses a non-empty folder it did not create", async () => {
    const out = join(root, "someone-else");
    await mkdir(out);
    await writeFile(join(out, "keep.md"), "mine");
    await expect(run([input, "--out", out])).rejects.toThrow(/not created by maru-memory-import/);
    expect(await readFile(join(out, "keep.md"), "utf8")).toBe("mine");
  });

  it("refuses output inside the export folder", async () => {
    await expect(run([input, "--out", join(input, "out")])).rejects.toThrow(/must not contain each other/);
  });

  it("requires both an input and --out", async () => {
    await expect(run([input])).rejects.toThrow(/usage:/);
  });
});
