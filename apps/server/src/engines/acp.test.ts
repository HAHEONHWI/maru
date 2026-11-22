import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acpEngine, acpPermissionChoice, startAcpWorker } from "./acp.js";
import { checkEngineContract } from "./contract.js";
import type { AcpWorker } from "./acp.js";

const FAKE_AGENT = String.raw`
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const marker = process.env.ACP_FAKE_MARK ?? "";
const mark = (name, value) => {
  if (marker.length === 0) return;
  writeFileSync(join(marker, name), value);
};
const write = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const notify = (method, params) => write({ jsonrpc: "2.0", method, params });
const sessions = new Map();
let nextSession = 1;

const update = (sessionId, value) => notify("session/update", { sessionId, update: value });
const chunk = (sessionId, value) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });

async function handle(method, params) {
  if (method === "initialize") return { protocolVersion: 1, agentCapabilities: {} };
  if (method === "session/new") {
    const sessionId = "synthetic-session-" + String(nextSession);
    nextSession += 1;
    sessions.set(sessionId, { prompts: 0 });
    mark("cwd", params.cwd);
    return { sessionId };
  }
  if (method === "session/prompt") return prompt(params);
  throw new Error("the fake agent has no " + method);
}

async function prompt(params) {
  const session = sessions.get(params.sessionId);
  if (session === undefined) throw new Error("unknown session");
  session.prompts += 1;
  mark("prompts", String(session.prompts));
  const said = params.prompt.map((block) => block.text ?? "").join("\n");
  chunk(params.sessionId, "working ");
  if (said.includes("SLOW")) {
    chunk(params.sessionId, "waiting");
    await new Promise((resolve) => {
      if (session.cancelled) {
        resolve();
        return;
      }
      session.wake = resolve;
    });
    return { stopReason: "cancelled" };
  }
  if (said.includes("TOOL")) {
    update(params.sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "call-1",
      title: "Read",
      kind: "read",
      status: "pending",
      rawInput: { path: "note.txt" },
    });
    update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "in_progress" });
    update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed" });
  }
  chunk(params.sessionId, "done");
  return { stopReason: "end_turn" };
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line.trim() === "") return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method === undefined) return;
  if (message.id === undefined) {
    if (message.method !== "session/cancel") return;
    const session = sessions.get(message.params.sessionId);
    if (session === undefined) return;
    session.cancelled = true;
    mark("cancel", "cancel");
    if (session.wake !== undefined) session.wake();
    return;
  }
  handle(message.method, message.params).then(
    (result) => write({ jsonrpc: "2.0", id: message.id, result }),
    (error) =>
      write({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: error instanceof Error ? error.message : "error" },
      }),
  );
});
`;

const dirs: string[] = [];
const workers: AcpWorker[] = [];

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.stop();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture(): Promise<{
  readonly folder: string;
  readonly marks: string;
  readonly config: { readonly name: string; readonly label: string; readonly command: readonly string[]; readonly env: Readonly<Record<string, string>> };
}> {
  const folder = await mkdtemp(join(tmpdir(), "maru-acp-folder-"));
  const marks = await mkdtemp(join(tmpdir(), "maru-acp-marks-"));
  dirs.push(folder, marks);
  const script = join(folder, "fake-acp-agent.mjs");
  await writeFile(script, FAKE_AGENT, "utf8");
  return {
    folder,
    marks,
    config: { name: "grok", label: "Grok Build", command: [process.execPath, script], env: { ACP_FAKE_MARK: marks } },
  };
}

function started(worker: Promise<AcpWorker>): Promise<AcpWorker> {
  return worker.then((value) => {
    workers.push(value);
    return value;
  });
}

describe("acpEngine", () => {
  it("describes an engine from its configuration", () => {
    const engine = acpEngine({
      name: "grok",
      label: "Grok Build",
      command: ["grok-agent", "--acp"],
      modes: { guarded: [], full: ["--force"] },
    });
    expect(engine).toMatchObject({
      name: "grok",
      label: "Grok Build",
      bin: "grok-agent",
      versionArgs: ["--version"],
      signInArgs: null,
      transcript: "live",
    });
    expect(engine.modes).toEqual({ guarded: [], full: ["--force"] });
  });

  it("passes the engine contract with a launcher", () => {
    const engine = acpEngine({ name: "grok", label: "Grok Build", command: ["grok-agent"] });
    expect(checkEngineContract(engine, ["grok"])).toEqual([]);
    expect(checkEngineContract(engine, ["claude"])).toEqual(["no launcher"]);
  });

  it("refuses a command with no binary", () => {
    expect(() => acpEngine({ name: "grok", label: "Grok Build", command: [] })).toThrow("needs a command");
  });
});

describe("acpPermissionChoice", () => {
  it("answers a tool request by mode", () => {
    const options = [
      { optionId: "allow", kind: "allow_once" },
      { optionId: "reject", kind: "reject_once" },
    ];
    expect(acpPermissionChoice("guarded", options)).toEqual({ outcome: "selected", optionId: "allow" });
    expect(acpPermissionChoice("read-only", options)).toEqual({ outcome: "selected", optionId: "reject" });
    expect(acpPermissionChoice("guarded", [])).toEqual({ outcome: "cancelled" });
  });
});

describe("startAcpWorker", () => {
  it("starts a session in the folder and maps the first turn to rows", async () => {
    const { folder, marks, config } = await fixture();
    const worker = await started(startAcpWorker(config, { folder, prompt: "TOOL please" }));
    const turn = await worker.first;
    expect(turn.stopReason).toBe("end_turn");
    expect(worker.rows).toEqual([
      { kind: "user", text: "TOOL please" },
      { kind: "assistant", text: "working " },
      { kind: "step", id: "call-1", tool: "Read", summary: '{"path":"note.txt"}', state: "done" },
      { kind: "assistant", text: "done" },
    ]);
    expect(await readFile(join(marks, "cwd"), "utf8")).toBe(folder);
    expect(worker.sessionId).toMatch(/^synthetic-session-/);
  });

  it("steers with a further prompt on the same session", async () => {
    const { folder, marks, config } = await fixture();
    const worker = await started(startAcpWorker(config, { folder, prompt: "first" }));
    await worker.first;
    const session = worker.sessionId;
    const second = await worker.steer("second");
    expect(second.stopReason).toBe("end_turn");
    expect(worker.sessionId).toBe(session);
    expect(worker.rows.filter((row) => row.kind === "user").map((row) => row.text)).toEqual(["first", "second"]);
    expect(worker.rows.at(-1)).toEqual({ kind: "assistant", text: "working done" });
    expect(await readFile(join(marks, "prompts"), "utf8")).toBe("2");
  });

  it("stops by cancelling the turn and ending the process", async () => {
    const { folder, marks, config } = await fixture();
    const worker = await started(startAcpWorker(config, { folder, prompt: "SLOW" }));
    const waiting = new Promise<void>((resolve) => {
      const stopListening = worker.onRows((rows) => {
        if (rows.some((row) => row.kind === "assistant" && row.text.includes("waiting"))) {
          stopListening();
          resolve();
        }
      });
    });
    await waiting;
    await worker.stop();
    await worker.exited;
    expect(await readFile(join(marks, "cancel"), "utf8")).toBe("cancel");
  });

  it("refuses a turn once stopped", async () => {
    const { folder, config } = await fixture();
    const worker = await started(startAcpWorker(config, { folder, prompt: "first" }));
    await worker.first;
    await worker.stop();
    await expect(worker.steer("second")).rejects.toThrow("stopped");
  });

  it("starts a CLI found in ~/.local/bin of HOME while PATH is /usr/bin:/bin", async () => {
    const { folder, marks, config } = await fixture();
    const home = join(folder, "home");
    const bin = join(home, ".local", "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "fake-acp"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(config.command[1] ?? "")}\n`);
    await chmod(join(bin, "fake-acp"), 0o755);
    const env = { HOME: home, PATH: "/usr/bin:/bin", npm_config_prefix: join(folder, "npm") };
    const worker = await started(startAcpWorker({ ...config, command: ["fake-acp"] }, { folder, prompt: "hello", env }));
    expect((await worker.first).stopReason).toBe("end_turn");
    expect(await readFile(join(marks, "cwd"), "utf8")).toBe(folder);
    await expect(
      startAcpWorker({ ...config, command: ["no-such-acp"] }, { folder, prompt: "hello", env }),
    ).rejects.toThrow(`Grok Build is not installed on this device. Checked: /usr/bin/no-such-acp, /bin/no-such-acp, ${bin}/no-such-acp, `);
  });

  it("fails when the configured command is not installed", async () => {
    const folder = await mkdtemp(join(tmpdir(), "maru-acp-folder-"));
    dirs.push(folder);
    await expect(
      startAcpWorker({ name: "grok", label: "Grok Build", command: [join(folder, "missing-agent")] }, { folder, prompt: "hi" }),
    ).rejects.toThrow();
  });
});

const OPT_IN = process.env["MARU_ACP_ENGINE_TEST_COMMAND"];

describe.skipIf(OPT_IN === undefined || OPT_IN.length === 0)("acp engine against an installed CLI", () => {
  it("starts, steers, and stops a real agent CLI", async () => {
    const folder = await mkdtemp(join(tmpdir(), "maru-acp-optin-"));
    dirs.push(folder);
    const command = (OPT_IN ?? "").split(" ").filter((part) => part.length > 0);
    const worker = await started(startAcpWorker({ name: "installed", label: "Installed ACP CLI", command }, { folder, prompt: "Reply with the word ready." }));
    await worker.first;
    expect(worker.rows.length).toBeGreaterThan(0);
    await worker.steer("Reply with the word again.");
    await worker.stop();
    await worker.exited;
  });
});
