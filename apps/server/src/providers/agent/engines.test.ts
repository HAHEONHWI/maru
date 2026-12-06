import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentAccount, AgentToolResult, ChatEngineName, ModelContent, Provider, ProviderCallOptions, Usage } from "../types.js";
import { closeAgentProcesses, createAgentProvider } from "./index.js";

const FAKE = fileURLToPath(new URL("./fake-agent.ts", import.meta.url));
const MARU_TOOL_TITLES: Readonly<Record<Exclude<ChatEngineName, "claude">, string>> = {
  antigravity: "Run mcp_maru_read",
  grok: "maru__read",
};
const dirs: string[] = [];

afterEach(async () => {
  await closeAgentProcesses();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.each(["antigravity", "grok"] as const)("%s as a chat engine", (engine) => {
  const account: AgentAccount = { id: `engine:${engine}`, provider: engine, wire: "agent" };

  it("answers, runs a Maru tool over MCP, and keeps the session for the next turn", async () => {
    const fixture = setup();
    const calls: string[] = [];
    const runTool = (call: { readonly name: string }): Promise<AgentToolResult> => {
      calls.push(call.name);
      return Promise.resolve({ text: "pineapple", isError: false });
    };
    const asked = user(`MARU_FAKE_ASK ${MARU_TOOL_TITLES[engine]}`);
    const first = await turn(fixture.provider, account, [asked], runTool);
    expect(first.text).toBe("done");
    expect(calls).toEqual(["read"]);
    expect(toolAnswers(fixture.fakeDir)).toEqual([{ content: [{ type: "text", text: "pineapple" }], isError: false }]);
    const second = await turn(fixture.provider, account, [asked, assistant("done"), user("again")], runTool);
    expect(second.text).toBe("ok");
    const methods = lines(fixture.fakeDir, "methods.log");
    expect(methods.filter((method) => method === "session/new")).toHaveLength(1);
    expect(methods).not.toContain("auth/status");
  });

  it("refuses a tool of the engine's own", async () => {
    const fixture = setup();
    const calls: string[] = [];
    const reply = await turn(fixture.provider, account, [user("MARU_FAKE_ASK run_terminal_command")], (call) => {
      calls.push(call.name);
      return Promise.resolve({ text: "ran", isError: false });
    });
    expect(reply.text).toBe("done");
    expect(calls).toEqual([]);
  });
});

describe("Antigravity after its prompt reply", () => {
  it("keeps the text it sends after the reply and counts its cached reads", async () => {
    const fixture = setup();
    const account: AgentAccount = { id: "engine:antigravity", provider: "antigravity", wire: "agent" };
    const reply = await turn(fixture.provider, account, [user("MARU_FAKE_LATE")], () => Promise.resolve({ text: "ran", isError: false }));
    expect(reply.text).toBe("working late");
    expect(reply.usage).toEqual({ input: 12, output: 5, cacheRead: 3, cacheWrite: null });
  });
});

describe("Antigravity thinking level", () => {
  it("sets the thinking level closest to the turn's effort after the model", async () => {
    const fixture = setup();
    const account: AgentAccount = { id: "engine:antigravity", provider: "antigravity", wire: "agent" };
    await turn(fixture.provider, account, [user("hello")], () => Promise.resolve({ text: "ran", isError: false }), { model: "synthetic-claude", effort: "max" });
    expect(lines(fixture.fakeDir, "config.log")).toEqual(["model=synthetic-claude", "thinking=xhigh"]);
  });

  it("leaves the thinking level alone when it already matches", async () => {
    const fixture = setup();
    const account: AgentAccount = { id: "engine:antigravity", provider: "antigravity", wire: "agent" };
    await turn(fixture.provider, account, [user("hello")], () => Promise.resolve({ text: "ran", isError: false }), { model: "synthetic-claude", effort: "high" });
    expect(lines(fixture.fakeDir, "config.log")).toEqual(["model=synthetic-claude"]);
  });
});

describe("Grok Build usage", () => {
  it("reads the turn usage the engine puts in the reply's _meta", async () => {
    const fixture = setup();
    const account: AgentAccount = { id: "engine:grok", provider: "grok", wire: "agent" };
    const reply = await turn(fixture.provider, account, [user("MARU_FAKE_META_USAGE")], () => Promise.resolve({ text: "ran", isError: false }));
    expect(reply.text).toBe("ok");
    expect(reply.usage).toEqual({ input: 20, output: 3, cacheRead: 12, cacheWrite: null });
  });
});

describe("Claude Code usage", () => {
  const account: AgentAccount = { id: "acct-claude", provider: "claude", wire: "agent" };

  it("adds the cache reads and writes the adapter counts apart to the input", async () => {
    const fixture = setup();
    const reply = await turn(fixture.provider, account, [user("MARU_FAKE_CACHE_USAGE")], () => Promise.resolve({ text: "ran", isError: false }));
    expect(reply.text).toBe("ok");
    expect(reply.usage).toEqual({ input: 9256, output: 4, cacheRead: 9000, cacheWrite: 250 });
  });

  it("reports no cache counts when the adapter sends none", async () => {
    const fixture = setup();
    const reply = await turn(fixture.provider, account, [user("hello")], () => Promise.resolve({ text: "ran", isError: false }));
    expect(reply.usage).toEqual({ input: 4, output: 1, cacheRead: null, cacheWrite: null });
  });
});

function setup(): { readonly provider: Provider; readonly fakeDir: string } {
  const fakeDir = mkdtempSync(join(tmpdir(), "maru-fake-"));
  dirs.push(fakeDir);
  const provider = createAgentProvider({ command: [process.execPath, FAKE], env: { MARU_FAKE_DIR: fakeDir, MARU_FAKE_USAGE_UPDATE: "1" }, idleMs: 60_000, liveIdleMs: 60_000 });
  return { provider, fakeDir };
}

async function turn(
  provider: Provider,
  account: AgentAccount,
  messages: readonly ModelContent[],
  runTool: NonNullable<ProviderCallOptions["runTool"]>,
  pick: { readonly model: string; readonly effort?: string } = { model: "" },
): Promise<{ readonly text: string; readonly usage: Usage | null }> {
  let text = "";
  let usage: Usage | null = null;
  const stream = provider.stream({ ...pick, system: "You are a test bot.", messages }, account, {
    conversation: { id: "conv-1", bot: "bot-1" },
    runTool,
  });
  for await (const event of stream) {
    if (event.type === "text") text += event.text;
    if (event.type === "usage") {
      const { type: _type, ...counts } = event;
      usage = counts;
    }
  }
  return { text, usage };
}

function user(text: string): ModelContent {
  return { role: "user", text };
}

function assistant(text: string): ModelContent {
  return { role: "assistant", text };
}

function lines(fakeDir: string, name: string): string[] {
  const path = join(fakeDir, name);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter((line) => line.length > 0);
}

function toolAnswers(fakeDir: string): unknown {
  return JSON.parse(readFileSync(join(fakeDir, "tools.json"), "utf8")) as unknown;
}
