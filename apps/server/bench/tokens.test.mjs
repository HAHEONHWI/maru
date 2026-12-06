import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createCache, pickById, renderCompare, SCENARIOS, summarize } from "./tokens.mjs";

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
