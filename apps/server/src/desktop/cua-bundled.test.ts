import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledCuaCandidates, cuaRunner, embeddedDaemon, findBundledCua, trackedCuaSource, type CuaDriverRoute, type DaemonChild } from "./cua-bundled.js";
import type { CommandRunner } from "./runner.js";

const BUNDLED = "/Applications/Maru.app/Contents/Resources/cua-driver/cua-driver";
const ENV = ["/usr/bin/env", "CUA_DRIVER_EMBEDDED=1", "CUA_DRIVER_HOST_BUNDLE_ID=com.chaeyn.maru.server"];

let root: string | null = null;
const servers: Server[] = [];

function temp(): string {
  root = mkdtempSync(join(tmpdir(), "maru-cua-bundled-"));
  return root;
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  if (root !== null) rmSync(root, { recursive: true, force: true });
  root = null;
});

function recorder(code = 0): { readonly calls: string[][]; readonly run: CommandRunner } {
  const calls: string[][] = [];
  return {
    calls,
    run: (command, args) => {
      calls.push([command, ...args]);
      return Promise.resolve({ code, stdout: "out", stderr: "" });
    },
  };
}

function route(kind: "bundled" | "installed", socket: (path: string) => Promise<string> = () => Promise.resolve("/s/cua.sock")): CuaDriverRoute {
  return { source: () => Promise.resolve(kind === "bundled" ? { kind, path: BUNDLED } : { kind }), socket };
}

describe("cua-driver bundled with Maru", () => {
  it("looks in /Applications and ~/Applications", () => {
    expect(bundledCuaCandidates("/Users/test-person")).toEqual([
      BUNDLED,
      "/Users/test-person/Applications/Maru.app/Contents/Resources/cua-driver/cua-driver",
    ]);
  });

  it("chooses the first bundled copy that passes the Developer ID check", async () => {
    const dir = temp();
    const [missing, unsigned, signed] = ["a", "b", "c"].map((name) => join(dir, name, "cua-driver"));
    for (const file of [unsigned, signed]) {
      mkdirSync(join(file ?? "", ".."), { recursive: true });
      writeFileSync(file ?? "", "");
    }
    const calls: string[][] = [];
    const run: CommandRunner = (command, args) => {
      calls.push([command, ...args]);
      return Promise.resolve({ code: args.at(-1) === signed ? 0 : 3, stdout: "", stderr: "" });
    };
    expect(await findBundledCua([missing ?? "", unsigned ?? "", signed ?? ""], run)).toEqual({ kind: "bundled", path: signed });
    expect(calls.map((call) => call.at(-1))).toEqual([unsigned, signed]);
    expect(calls[0]?.slice(0, 3)).toEqual(["codesign", "--verify", "--strict"]);
    expect(calls[0]?.[3]).toMatch(/^--test-requirement==identifier "com\.chaeyn\.maru\.cua-driver" and anchor apple generic and /);
  });

  it("falls back to the installed cua-driver when no bundled copy passes", async () => {
    const dir = temp();
    const file = join(dir, "cua-driver");
    writeFileSync(file, "");
    expect(await findBundledCua([join(dir, "missing"), file], recorder(1).run)).toEqual({ kind: "installed" });
  });

  it("runs the installed cua-driver and every other command unchanged", async () => {
    const { calls, run } = recorder();
    await cuaRunner(run, route("installed"))("cua-driver", ["call", "list_apps"], "{}");
    await cuaRunner(run, route("bundled"))("open", ["-a", "Calculator"]);
    expect(calls).toEqual([
      ["cua-driver", "call", "list_apps"],
      ["open", "-a", "Calculator"],
    ]);
  });

  it("runs the bundled cua-driver in embedded mode and sends calls to Maru's own daemon", async () => {
    const { calls, run } = recorder();
    const bundled = cuaRunner(run, route("bundled"));
    await bundled("cua-driver", ["--version"]);
    await bundled("cua-driver", ["permissions", "status", "--json"]);
    await bundled("cua-driver", ["call", "click", "{}"]);
    expect(calls).toEqual([
      [...ENV, BUNDLED, "--version"],
      [...ENV, BUNDLED, "permissions", "status", "--json"],
      [...ENV, BUNDLED, "call", "--socket", "/s/cua.sock", "click", "{}"],
    ]);
  });

  it("raises the permission prompts from Maru instead of CuaDriver.app", async () => {
    const { calls, run } = recorder();
    const granted = await cuaRunner(run, route("bundled"))("cua-driver", ["permissions", "grant"]);
    expect(granted).toEqual({ code: 0, stdout: JSON.stringify({ guide: "started" }), stderr: "" });
    expect(calls.map((call) => call[0])).toEqual(["/usr/bin/osascript", "/usr/sbin/screencapture"]);
    expect(calls[0]?.join(" ")).toContain("AXIsProcessTrustedWithOptions");
    expect(calls.flat()).not.toContain(BUNDLED);
  });

  it("answers a failed call when the bundled daemon does not start", async () => {
    const { calls, run } = recorder();
    const down = route("bundled", () => Promise.reject(new Error("The cua-driver bundled with Maru did not start.")));
    expect(await cuaRunner(run, down)("cua-driver", ["call", "list_apps"])).toEqual({
      code: 1,
      stdout: "",
      stderr: "The cua-driver bundled with Maru did not start.",
    });
    expect(calls).toEqual([]);
  });
});

describe("cua-driver source tracking", () => {
  function tracked(options: { readonly now?: () => number; readonly onBundledChanged?: () => void } = {}) {
    const dir = temp();
    const file = join(dir, "Maru.app", "cua-driver");
    const signed = { value: true };
    const verified: string[] = [];
    const run: CommandRunner = (_command, args) => {
      verified.push(args.at(-1) ?? "");
      return Promise.resolve({ code: signed.value ? 0 : 3, stdout: "", stderr: "" });
    };
    const put = (mtime: number): void => {
      mkdirSync(join(dir, "Maru.app"), { recursive: true });
      writeFileSync(file, "driver");
      utimesSync(file, new Date(mtime), new Date(mtime));
    };
    return { file, signed, verified, put, source: trackedCuaSource([file], run, options) };
  }

  it("switches from installed to bundled when the app update brings the bundle later", async () => {
    const { file, verified, put, source } = tracked();
    expect(await source()).toEqual({ kind: "installed" });
    expect(await source()).toEqual({ kind: "installed" });
    expect(verified).toEqual([]);
    put(1_000_000);
    expect(await source()).toEqual({ kind: "bundled", path: file });
    expect(verified).toEqual([file]);
  });

  it("does not run codesign again while the bundled file is unchanged", async () => {
    const { verified, put, source } = tracked();
    put(1_000_000);
    await source();
    await source();
    await Promise.all([source(), source()]);
    expect(verified).toHaveLength(1);
  });

  it("verifies a replaced bundle again and stops the old embedded daemon", async () => {
    let stopped = 0;
    const { signed, verified, put, source } = tracked({ onBundledChanged: () => (stopped += 1) });
    put(1_000_000);
    expect((await source()).kind).toBe("bundled");
    put(2_000_000);
    expect((await source()).kind).toBe("bundled");
    expect(verified).toHaveLength(2);
    expect(stopped).toBe(1);
    signed.value = false;
    put(3_000_000);
    expect(await source()).toEqual({ kind: "installed" });
    expect(stopped).toBe(2);
  });

  it("retries a bundle that failed the check only after the retry interval", async () => {
    let clock = 0;
    const { signed, verified, put, source } = tracked({ now: () => clock });
    signed.value = false;
    put(1_000_000);
    expect(await source()).toEqual({ kind: "installed" });
    expect(await source()).toEqual({ kind: "installed" });
    expect(verified).toHaveLength(1);
    signed.value = true;
    clock += 6 * 60 * 1000;
    expect((await source()).kind).toBe("bundled");
    expect(verified).toHaveLength(2);
  });
});

describe("embedded cua-driver daemon", () => {
  function setup() {
    const dir = temp();
    const driver = join(dir, "cua-driver");
    writeFileSync(driver, "");
    const socketPath = join(dir, "cua.sock");
    const spawned: string[] = [];
    const killed: string[] = [];
    const listening = (path: string, socket: string): DaemonChild => {
      spawned.push(path);
      const server = createServer();
      servers.push(server);
      server.listen(socket);
      return {
        kill: () => {
          killed.push(path);
          server.close();
        },
        once: () => undefined,
      };
    };
    return { driver, socketPath, spawned, killed, listening };
  }

  it("starts one daemon on Maru's socket and reuses it", async () => {
    const { driver, socketPath, spawned, listening } = setup();
    const socket = embeddedDaemon({ socketPath, spawnDaemon: listening });
    const [first, second] = await Promise.all([socket(driver), socket(driver)]);
    expect([first, second]).toEqual([socketPath, socketPath]);
    expect(await socket(driver)).toBe(socketPath);
    expect(spawned).toEqual([driver]);
  });

  it("restarts the daemon when an app update replaced the bundled cua-driver", async () => {
    const { driver, socketPath, spawned, killed, listening } = setup();
    const socket = embeddedDaemon({ socketPath, spawnDaemon: listening });
    await socket(driver);
    utimesSync(driver, new Date(), new Date(Date.now() + 60_000));
    expect(await socket(driver)).toBe(socketPath);
    expect(spawned).toEqual([driver, driver]);
    expect(killed).toEqual([driver]);
  });

  it("stops the running daemon on request", async () => {
    const { driver, socketPath, killed, listening } = setup();
    const socket = embeddedDaemon({ socketPath, spawnDaemon: listening });
    await socket(driver);
    socket.stop();
    expect(killed).toEqual([driver]);
  });

  it("gives up and stops a daemon that never accepts connections", async () => {
    const { driver, socketPath } = setup();
    const killed: string[] = [];
    const silent = (path: string): DaemonChild => ({ kill: () => killed.push(path), once: () => undefined });
    const socket = embeddedDaemon({ socketPath, spawnDaemon: silent, startMs: 300 });
    await expect(socket(driver)).rejects.toThrow("The cua-driver bundled with Maru did not start.");
    expect(killed).toEqual([driver]);
  });
});
