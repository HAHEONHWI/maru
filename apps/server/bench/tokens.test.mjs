import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { assertOutsideUserData, createCache, isPromptSuggestion, mismatchText, pickById, renderCompare, reportedSummary, SCENARIOS, sessionFiles, summarize } from "./tokens.mjs";

const SPEC_0063_SCENARIOS = "c905bfd40cb14ab4623a12dfc8774e0f1398c3133303d788fda5304ee1091c7b";

function chat(system, turns) {
  const messages = [{ role: "system", content: system }];
  for (const [index, text] of turns.entries()) messages.push({ role: index % 2 === 0 ? "user" : "assistant", content: text });
  return { model: "fake-model", messages };
}

function measured(bodies) {
  const cache = createCache();
  return summarize(
    bodies.map((body) => ({ body, counted: cache.account(body) })),
    false,
  );
}

const hundred = (letter) => letter.repeat(400);

describe("the hit and the ceiling from the 2nd request on", () => {
  it("leave out the first request, which has nothing to read", () => {
    const system = "s".repeat(8000);
    const result = measured([
      chat(system, [hundred("a")]),
      chat(system, [hundred("a"), hundred("b"), hundred("c")]),
      chat(system, [hundred("a"), hundred("b"), hundred("c"), hundred("d"), hundred("e")]),
    ]);
    expect(result.cacheHit).toBeCloseTo((2100 + 2300) / (2100 + 2300 + 2500), 10);
    expect(result.hitFromSecond).toBeCloseTo((2100 + 2300) / (2300 + 2500), 10);
    expect(result.ceilingFromSecond).toBeCloseTo((2100 + 2300) / (2300 + 2500), 10);
  });

  it("count what the request before began with even when the prefix is too short to cache", () => {
    const system = "s".repeat(2000);
    const result = measured([
      chat(system, [hundred("a")]),
      chat(system, [hundred("a"), hundred("b"), hundred("c")]),
      chat(system, [hundred("a"), hundred("b"), hundred("c"), hundred("d"), hundred("e")]),
    ]);
    expect(result.hitFromSecond).toBe(0);
    expect(result.ceilingFromSecond).toBeCloseTo((600 + 800) / (800 + 1000), 10);
  });

  it("are zero for a conversation of one request", () => {
    const result = measured([chat("s".repeat(8000), [hundred("a")])]);
    expect(result.hitFromSecond).toBe(0);
    expect(result.ceilingFromSecond).toBe(0);
  });
});

describe("--compare", () => {
  const result = (hit) => ({ inputTotal: 10, inputMedian: 5, inputLast: 6, billedTotal: 9, billedMedian: 4, cacheHit: 0.5, systemChanges: 0, ...hit });
  const report = (hit) => ({ wires: [{ id: "chat", scenarios: [{ id: "chat-24", result: result(hit) }] }] });

  it("shows the hit and the ceiling from the 2nd request on next to each other", () => {
    const table = renderCompare(report({ hitFromSecond: 0.9, ceilingFromSecond: 0.95 }), report({ hitFromSecond: 0.98, ceilingFromSecond: 0.99 }));
    expect(table).toContain("| chat | chat-24 | Cache hit from the 2nd request on | 90.0% | 98.0% |  |");
    expect(table).toContain("| chat | chat-24 | Ceiling from the 2nd request on | 95.0% | 99.0% |  |");
  });

  it("leaves those rows out when the earlier report has no such measure", () => {
    const table = renderCompare(report({}), report({ hitFromSecond: 0.98, ceilingFromSecond: 0.99 }));
    expect(table).not.toContain("2nd request");
    expect(table).toContain("Cache hit (read / input)");
  });
});

describe("the scenarios", () => {
  it("keep the four conversations of spec 0063 unchanged", () => {
    const digest = createHash("sha256").update(JSON.stringify(SCENARIOS.slice(0, 4))).digest("hex");
    expect(digest).toBe(SPEC_0063_SCENARIOS);
  });

  it("add 24 chat turns, 24 turns with 8 tool turns and two reactions, and 20 memory turns", () => {
    const [chat24, tools24, memory20] = pickById(SCENARIOS, "chat-24,tools-24,memory-20", "scenario");
    expect(chat24?.turns).toHaveLength(24);
    expect(chat24?.turns.every((turn) => turn.steps === undefined)).toBe(true);
    const toolTurns = tools24?.turns.filter((turn) => turn.steps?.some((step) => (step.calls ?? []).length > 0)) ?? [];
    expect(tools24?.turns).toHaveLength(24);
    expect(toolTurns).toHaveLength(8);
    expect(toolTurns.some((turn) => turn.steps.some((step) => (step.calls ?? []).length > 1))).toBe(true);
    expect(toolTurns.some((turn) => turn.steps.filter((step) => (step.calls ?? []).length > 0).length >= 2)).toBe(true);
    expect(tools24?.turns.filter((turn) => turn.react === true)).toHaveLength(2);
    expect(tools24?.turns[0]?.steps).toBeUndefined();
    expect(memory20?.turns).toHaveLength(20);
    expect(memory20?.facts).toBe(150);
  });
});

describe("--scenario and --wire", () => {
  const items = [{ id: "chat" }, { id: "tools" }, { id: "long" }];

  it("take one id or a comma list", () => {
    expect(pickById(items, null, "scenario")).toEqual(items);
    expect(pickById(items, "tools", "scenario")).toEqual([{ id: "tools" }]);
    expect(pickById(items, "long, chat", "scenario")).toEqual([{ id: "chat" }, { id: "long" }]);
  });

  it("refuse an unknown id", () => {
    expect(() => pickById(items, "chat,nope", "scenario")).toThrow("no scenario nope");
  });
});

describe("the provider-reported counts", () => {
  const request = (total, read, write, output) => ({ counted: { total, read, write }, output });
  const chatWire = { reports: "request", cacheWrite: false };
  const sdkWire = { reports: "turn", cacheWrite: true };

  it("agree with the bench when every stored turn sum equals its requests", () => {
    const summary = reportedSummary(
      [
        { requests: [request(6000, 0, 0, 5)], stored: { input: 6000, cacheRead: 0, cacheWrite: null, output: 5, reports: 1 } },
        {
          requests: [request(6100, 5900, 0, 3), request(6400, 6050, 0, 9)],
          stored: { input: 12500, cacheRead: 11950, cacheWrite: null, output: 12, reports: 2 },
        },
      ],
      chatWire,
    );
    expect(summary.mismatches).toEqual([]);
    expect(summary).toMatchObject({ input: 18500, cacheRead: 11950, cacheWrite: null, output: 17, reports: 3, fromSecondTurn: false });
    expect(summary.hitFromSecond).toBeCloseTo(11950 / 12500, 10);
    expect(summary.countedHitFromSecond).toBeCloseTo(11950 / 12500, 10);
  });

  it("expect one report per turn on a wire that sums its requests", () => {
    const turns = [{ requests: [request(6000, 0, 4000, 5), request(6200, 6000, 200, 4)], stored: { input: 12200, cacheRead: 6000, cacheWrite: 4200, output: 9, reports: 1 } }];
    expect(reportedSummary(turns, sdkWire).mismatches).toEqual([]);
    expect(reportedSummary(turns, sdkWire).fromSecondTurn).toBe(true);
    expect(reportedSummary(turns, chatWire).mismatches).toEqual([
      { turn: 1, measure: "cacheWrite", counted: null, reported: 4200 },
      { turn: 1, measure: "reports", counted: 2, reported: 1 },
    ]);
  });

  it("name each turn and measure that differs, and by how much", () => {
    const summary = reportedSummary(
      [
        { requests: [request(6000, 0, 4000, 5)], stored: { input: 6012, cacheRead: 0, cacheWrite: 4000, output: 5, reports: 1 } },
        { requests: [request(6100, 6000, 100, 3)], stored: null },
      ],
      sdkWire,
    );
    expect(summary.mismatches).toEqual([
      { turn: 1, measure: "input", counted: 6000, reported: 6012 },
      { turn: 2, measure: "input", counted: 6100, reported: 0 },
      { turn: 2, measure: "cacheRead", counted: 6000, reported: null },
      { turn: 2, measure: "cacheWrite", counted: 100, reported: null },
      { turn: 2, measure: "output", counted: 3, reported: 0 },
      { turn: 2, measure: "reports", counted: 1, reported: 0 },
    ]);
    expect(mismatchText({ run: 2, ...summary.mismatches[0] })).toBe("run 2 turn 1 input: provider 6,012, bench 6,000, +12");
    expect(mismatchText({ run: 1, ...summary.mismatches[2] })).toBe("run 1 turn 2 cacheRead: provider not reported, bench 6,000");
  });
});

describe("the bench data folder", () => {
  it("is refused inside the user's data folder", () => {
    vi.stubEnv("MARU_HOME", "/srv/person/.maru");
    try {
      expect(() => assertOutsideUserData("/srv/person/.maru/bench")).toThrow("inside the user's data folder");
      expect(() => assertOutsideUserData("/srv/person/.maru")).toThrow("inside the user's data folder");
      expect(() => assertOutsideUserData(path.join("/var/tmp", "maru-bench-tokens-home-x", "maru"))).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the engine session files of a scenario", () => {
  it("count the files the scenario kept in an account's engine home and name every file elsewhere", () => {
    const home = mkdtempSync(path.join(tmpdir(), "maru-bench-tokens-files-"));
    const dataDir = path.join(home, "maru");
    const file = (folder, name, at) => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, name), "{}\n");
      utimesSync(path.join(folder, name), at, at);
    };
    const id = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-6d6172757475`;
    const engineProjects = path.join(dataDir, "engines", "claude-sdk-home", "bench-agent", "projects", "-bot");
    try {
      file(engineProjects, `${id("a")}.jsonl`, new Date(2_000_000));
      file(engineProjects, `${id("b")}.jsonl`, new Date(1_000_000));
      file(engineProjects, "notes.jsonl", new Date(2_000_000));
      file(path.join(home, ".claude", "projects", "-bot"), `${id("c")}.jsonl`, new Date(2_000_000));
      const found = sessionFiles(dataDir, 1_500_000);
      expect(found.kept).toBe(1);
      expect(found.elsewhere).toEqual([path.join(home, ".claude", "projects", "-bot", `${id("c")}.jsonl`)]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("a live Claude Code session's prompt suggestion", () => {
  const suggestion = "[SUGGESTION MODE: Suggest what the user might naturally type next into Claude Code.]\n\nReply with ONLY the suggestion.";
  const body = (messages) => ({ model: "claude-sonnet-5-5", tools: [{ name: "mcp__maru__read" }], messages });

  it("is told apart from a turn request by its last user message", () => {
    expect(isPromptSuggestion(body([{ role: "user", content: "hi" }, { role: "assistant", content: "Answer 1" }, { role: "user", content: [{ type: "text", text: suggestion }] }]))).toBe(true);
    expect(isPromptSuggestion(body([{ role: "user", content: "hi" }]))).toBe(false);
    expect(isPromptSuggestion(body([{ role: "user", content: suggestion }, { role: "assistant", content: "ok" }, { role: "user", content: "next" }]))).toBe(false);
  });
});
