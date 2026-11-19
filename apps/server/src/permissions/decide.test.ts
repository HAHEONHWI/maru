import { describe, expect, it } from "vitest";
import {
  decide,
  resolveMode,
  type DecideBot,
  type DecideRequest,
  type Decision,
  type ResolvedMode,
} from "./decide.js";

const allow: DecideBot = { allowlist: ["npm test"], orchestrator: false };
const lead: DecideBot = { allowlist: ["npm test"], orchestrator: true };

function request(overrides: Partial<DecideRequest> = {}): DecideRequest {
  return {
    tool: "tool",
    effect: "read",
    contained: true,
    command: null,
    alwaysAsk: false,
    settingsChange: false,
    review: null,
    ...overrides,
  };
}

interface Case {
  readonly name: string;
  readonly mode: ResolvedMode;
  readonly decision: Decision;
  readonly request: DecideRequest;
  readonly bot?: DecideBot;
}

function at(
  name: string,
  mode: ResolvedMode,
  decision: Decision,
  overrides: Partial<DecideRequest>,
  bot?: DecideBot,
): Case {
  return bot === undefined
    ? { name, mode, decision, request: request(overrides) }
    : { name, mode, decision, request: request(overrides), bot };
}

const modes = ["read-only", "guarded", "workspace", "full"] as const;

const cases: readonly Case[] = [
  ...modes.map((mode) => at(`read ${mode}`, mode, "allow", { effect: "read", tool: "read" })),
  ...modes.map((mode) =>
    at(`write inside ${mode}`, mode, mode === "read-only" ? "deny" : "allow", {
      effect: "write",
      tool: "write",
      contained: true,
    }),
  ),
  ...modes.map((mode) =>
    at(`write outside ${mode}`, mode, mode === "full" ? "allow" : "deny", {
      effect: "write",
      tool: "write",
      contained: false,
    }),
  ),
  at("guarded allowlist hit", "guarded", "allow", { effect: "command", tool: "shell", command: "npm test --watch" }),
  at("guarded allowlist exact", "guarded", "allow", { effect: "command", tool: "shell", command: "  npm test  " }),
  at("guarded allowlist miss", "guarded", "ask", { effect: "command", tool: "shell", command: "npm testing" }),
  at("guarded allowlist does not cover a pipe", "guarded", "ask", {
    effect: "command",
    tool: "shell",
    command: "npm test | true",
  }),
  at("guarded allowlist does not cover a redirect", "guarded", "ask", {
    effect: "command",
    tool: "shell",
    command: "npm test > out.txt",
  }),
  at("guarded no command", "guarded", "ask", { effect: "command", tool: "shell", command: null }),
  at("read-only command", "read-only", "deny", { effect: "command", tool: "shell", command: "npm test" }),
  at("full command", "full", "allow", { effect: "command", tool: "shell", command: "npm testing" }),
  at("workspace command without review", "workspace", "ask", {
    effect: "command",
    tool: "shell",
    command: "npm test",
    review: null,
  }),
  at("workspace command cleared even off the allowlist", "workspace", "allow", {
    effect: "command",
    tool: "shell",
    command: "npm testing",
    review: "cleared",
  }),
  at("workspace command not cleared", "workspace", "ask", {
    effect: "command",
    tool: "shell",
    command: "npm test",
    review: "not-cleared",
  }),
  ...modes.map((mode) => at(`send ${mode}`, mode, "ask", { effect: "send", tool: "shell" })),
  at("send in full stays ask after a cleared review", "full", "ask", {
    effect: "send",
    tool: "shell",
    review: "cleared",
    alwaysAsk: true,
  }),
  ...modes.map((mode) =>
    at(`irreversible ${mode}`, mode, mode === "read-only" ? "deny" : "ask", {
      effect: "irreversible",
      tool: "delete",
      review: null,
    }),
  ),
  at("irreversible full cleared", "full", "allow", { effect: "irreversible", tool: "delete", review: "cleared" }),
  at("irreversible full not cleared", "full", "ask", { effect: "irreversible", tool: "delete", review: "not-cleared" }),
  at("irreversible guarded cleared still asks", "guarded", "ask", {
    effect: "irreversible",
    tool: "delete",
    review: "cleared",
  }),
  at("irreversible workspace cleared still asks", "workspace", "ask", {
    effect: "irreversible",
    tool: "delete",
    review: "cleared",
  }),
  at("always-ask command in full", "full", "allow", {
    effect: "command",
    tool: "shell",
    command: "git push",
    alwaysAsk: true,
  }),
  at("always-ask command in guarded", "guarded", "ask", {
    effect: "command",
    tool: "shell",
    command: "git push",
    alwaysAsk: true,
  }),
  at("always-ask command in read-only", "read-only", "ask", {
    effect: "command",
    tool: "shell",
    command: "npm publish",
    alwaysAsk: true,
  }),
  at("always-ask command in workspace", "workspace", "ask", {
    effect: "command",
    tool: "shell",
    command: "git push",
    alwaysAsk: true,
    review: "cleared",
  }),
  at("settings change by a non-orchestrator is denied in full", "full", "deny", { settingsChange: true }, allow),
  at("settings change by the orchestrator asks in full", "full", "ask", { settingsChange: true }, lead),
  at(
    "settings change by a non-orchestrator is denied in read-only",
    "read-only",
    "deny",
    { settingsChange: true, effect: "write" },
    allow,
  ),
  at("settings change by the orchestrator asks in guarded", "guarded", "ask", { settingsChange: true }, lead),
];

describe("decide", () => {
  it.each(cases)("$name", (item) => {
    expect(decide(item.mode, item.request, item.bot ?? allow)).toBe(item.decision);
  });

  it("resolves conversation, then bot, then account, then guarded", () => {
    expect(resolveMode({ conversation: "full", bot: "read-only", account: "workspace" })).toBe("full");
    expect(resolveMode({ conversation: null, bot: "workspace", account: "full" })).toBe("workspace");
    expect(resolveMode({ conversation: null, bot: null, account: "read-only" })).toBe("read-only");
    expect(resolveMode({ conversation: null, bot: null, account: null })).toBe("guarded");
  });
});
