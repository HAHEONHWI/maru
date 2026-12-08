import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cohereNano, type NanoEngine, type NanoOptions } from "./nano.js";
import { replay } from "./registry.js";
import { writeNanoStub } from "./voice-stubs.test-util.js";

const folders: string[] = [];
const engines: NanoEngine[] = [];

afterEach(() => {
  for (const engine of engines.splice(0)) engine.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface World {
  readonly engine: NanoEngine;
  readonly folder: string;
  started(): { pid: number; model: string; runtime: string }[];
}

function world(options: Partial<NanoOptions> = {}): World {
  const folder = mkdtempSync(join(tmpdir(), "maru-nano-test-"));
  folders.push(folder);
  const engine = cohereNano({ dataDir: join(folder, "data"), installed: () => Promise.resolve(true), worker: writeNanoStub(folder), ...options });
  engines.push(engine);
  return {
    engine,
    folder,
    started: () => {
      try {
        return readFileSync(join(folder, "started"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { pid: number; model: string; runtime: string });
      } catch {
        return [];
      }
    },
  };
}

async function heard(engine: NanoEngine, bytes: number, language: string | null = null, signal = new AbortController().signal): Promise<string> {
  let text = "";
  for await (const chunk of engine.stream(replay([new Uint8Array(bytes)]), { language, signal })) text += chunk.text;
  return text.trim();
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("built-in speech-to-text engine", () => {
  it("is not ready until the install finished", async () => {
    const { engine } = world({ installed: () => Promise.resolve(false) });
    await expect(engine.check()).resolves.toEqual({ ready: false, reason: "not_installed" });
  });

  it("keeps one resident child process with the model and runtime folders for every utterance", async () => {
    const at = world();
    expect(await heard(at.engine, 3_200)).toBe("Heard 3200 bytes.");
    expect(await heard(at.engine, 4_000, "en")).toBe("Heard 4000 bytes in en.");
    const started = at.started();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ model: join(at.folder, "data", "voice", "cohere-nano"), runtime: join(at.folder, "data", "voice", "runtime") });
    expect(at.engine.pid()).toBe(started[0]?.pid);
  });

  it("answers utterances in the order they came", async () => {
    const { engine } = world();
    const answers = await Promise.all([heard(engine, 100), heard(engine, 200), heard(engine, 300)]);
    expect(answers).toEqual(["Heard 100 bytes.", "Heard 200 bytes.", "Heard 300 bytes."]);
  });

  it("passes an engine error on and keeps the process", async () => {
    const at = world();
    await expect(heard(at.engine, 6)).rejects.toThrow("the built-in engine failed: bad audio");
    expect(await heard(at.engine, 12)).toBe("Heard 12 bytes.");
    expect(at.started()).toHaveLength(1);
  });

  it("starts a new process after a crash", async () => {
    const at = world();
    await expect(heard(at.engine, 8)).rejects.toThrow("the built-in engine stopped");
    expect(await heard(at.engine, 12)).toBe("Heard 12 bytes.");
    expect(at.started()).toHaveLength(2);
  });

  it("stops a process over the memory cap and starts a new one for the next utterance", async () => {
    let over = true;
    let measured = 0;
    const at = world({
      memoryCapBytes: 1_000,
      pollMs: 10,
      rss: (pid) => {
        measured = pid;
        return Promise.resolve(over ? 2_000 : 10);
      },
    });
    await expect(heard(at.engine, 10)).rejects.toThrow("used more than");
    const killed = measured;
    expect(killed).toBeGreaterThan(0);
    await expect.poll(() => alive(killed)).toBe(false);
    over = false;
    expect(await heard(at.engine, 12)).toBe("Heard 12 bytes.");
    expect(at.engine.pid()).not.toBe(killed);
  });

  it("stops a process that takes too long", async () => {
    const at = world({ baseTimeoutMs: 200 });
    const answer = heard(at.engine, 10);
    await expect.poll(() => at.started().length).toBe(1);
    const pid = at.engine.pid() ?? 0;
    await expect(answer).rejects.toThrow("took longer than");
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it("unloads the model after it sat idle", async () => {
    const at = world({ idleMs: 50 });
    await heard(at.engine, 12);
    const pid = at.engine.pid() ?? 0;
    await expect.poll(() => alive(pid)).toBe(false);
    expect(at.engine.pid()).toBeNull();
    expect(await heard(at.engine, 14)).toBe("Heard 14 bytes.");
    expect(at.started()).toHaveLength(2);
  });

  it("gives up on a cancelled utterance without waiting for the process", async () => {
    const at = world();
    const abort = new AbortController();
    const hanging = heard(at.engine, 10, null, abort.signal);
    await expect.poll(() => at.started().length).toBe(1);
    abort.abort();
    await expect(hanging).rejects.toThrow("cancelled");
  });

  it("stops the process when Maru Server stops", async () => {
    const at = world();
    await heard(at.engine, 12);
    const pid = at.engine.pid() ?? 0;
    at.engine.stop();
    await expect.poll(() => alive(pid)).toBe(false);
  });
});
