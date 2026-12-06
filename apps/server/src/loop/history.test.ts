import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { insertMessage, listStoredMessages, type StepData } from "../conversations/messages.js";
import { attachReactionLines } from "../conversations/reactions.js";
import { removeTempDirs } from "../db/temp-database.test-util.js";
import { attachRecall } from "../memory/attach.js";
import { RECALL_HEADER } from "../memory/recall.js";
import { ask, BOT, openWorld, say, type World } from "../memory/world.test-util.js";
import { contextFor, earlierResult, EARLIER_RESULT_CHARS, skillsSection, SKILL_LINE_CHARS, toContents } from "./context.js";

const worlds: World[] = [];

afterEach(() => {
  for (const made of worlds.splice(0)) made.db.close();
  removeTempDirs();
});

async function world(): Promise<World> {
  const made = await openWorld();
  worlds.push(made);
  return made;
}

function step(made: World, turnId: string, callId: string, result: string): void {
  const data: StepData = { tool: "read", status: "done", summary: "Read report.md", narration: null, callId, arguments: "{\"path\":\"report.md\"}", batch: turnId, result };
  insertMessage(made.db, {
    id: randomUUID(),
    conversationId: made.main,
    kind: "step",
    authorBotId: BOT,
    turnId,
    text: data.summary,
    data,
    createdAt: "2026-12-01T10:00:01.000Z",
    unread: false,
  });
}

function toolTexts(contents: ReturnType<typeof toContents>): string[] {
  return contents.flatMap((content) => (content.role === "tool" ? [content.text] : []));
}

describe("earlierResult", () => {
  it("leaves a result at the limit alone", () => {
    const text = "r".repeat(EARLIER_RESULT_CHARS);
    expect(earlierResult(text)).toBe(text);
    expect(earlierResult("")).toBe("");
  });

  it("keeps the start and the end of a longer result and says how much is left out", () => {
    const text = `${"a".repeat(3_000)}${"m".repeat(36_200)}${"z".repeat(800)}`;
    const short = earlierResult(text);
    const note = "[36200 characters of this earlier result are left out here. Run the tool again if you need them.]";
    expect(short === `${"a".repeat(3_000)}\n${note}\n${"z".repeat(800)}`).toBe(true);
    expect(short.length).toBeLessThanOrEqual(EARLIER_RESULT_CHARS);
    expect(earlierResult(short) === short).toBe(true);
  });

  it("does not cut a character in two", () => {
    const text = `${"a".repeat(2_999)}😀${"m".repeat(5_000)}😀${"z".repeat(799)}`;
    const short = earlierResult(text);
    expect(short.startsWith(`${"a".repeat(2_999)}\n[`)).toBe(true);
    expect(short.endsWith(`]\n${"z".repeat(799)}`)).toBe(true);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(short)).toBe(false);
  });
});

describe("tool results in history", () => {
  it("shortens a long result of an earlier turn and keeps one of the running turn whole", async () => {
    const made = await world();
    const long = "line of the report\n".repeat(2_000);
    const first = ask(made, made.main, "Read the report.");
    step(made, first.turnId, "call-1", long);
    step(made, first.turnId, "call-2", "short result");
    say(made, made.main, "bot", "Read it.", "2026-12-01", { turnId: first.turnId });
    const second = ask(made, made.main, "Read it again.");
    step(made, second.turnId, "call-3", long);
    const rows = listStoredMessages(made.db, made.main);

    const running = toolTexts(contextFor(rows, { id: second.turnId, trigger: "user" }, null));
    expect(running.length).toBe(3);
    expect(running[0] === earlierResult(long)).toBe(true);
    expect(running[0]?.length).toBeLessThanOrEqual(EARLIER_RESULT_CHARS);
    expect(running[1]).toBe("short result");
    expect(running[2] === long).toBe(true);

    const next = ask(made, made.main, "Thanks.");
    const later = toolTexts(contextFor(listStoredMessages(made.db, made.main), { id: next.turnId, trigger: "user" }, null));
    expect(later.map((text) => text.length)).toEqual([running[0]?.length, "short result".length, running[0]?.length]);
    expect(later[0] === running[0]).toBe(true);
    expect(later[2] === running[0]).toBe(true);
  });

  it("keeps every result whole when no turn is named", async () => {
    const made = await world();
    const long = "x".repeat(10_000);
    const first = ask(made, made.main, "Read the report.");
    step(made, first.turnId, "call-1", long);
    expect(toolTexts(toContents(listStoredMessages(made.db, made.main))).map((text) => text.length)).toEqual([long.length]);
  });
});

describe("attachReactionLines", () => {
  it("stores the lines once on the person's message, before the recall note", async () => {
    const made = await world();
    say(made, made.seat, "person", "We moved the Orchid launch date to March 3.", "2026-11-20");
    const asked = ask(made, made.main, "What is the Orchid launch date?");
    expect(attachReactionLines(made.db, asked.turnId, ["The user reacted star to message m-1."])).toBe(true);
    attachRecall(made.db, made.dataDir, { id: asked.turnId, conversationId: made.main, botId: BOT });
    const first = toContents(listStoredMessages(made.db, made.main)).at(-1);
    expect(first?.text).toContain("What is the Orchid launch date?\n\n[reactions]\nThe user reacted star to message m-1.\n\n");
    expect(first?.text.indexOf("[reactions]")).toBeLessThan(first?.text.indexOf(RECALL_HEADER) ?? -1);

    expect(attachReactionLines(made.db, asked.turnId, ["The user reacted bolt to message m-2."])).toBe(true);
    expect(toContents(listStoredMessages(made.db, made.main)).at(-1)).toEqual(first);
  });

  it("writes nothing for no lines, and says so when the turn has no message of the person", async () => {
    const made = await world();
    const asked = ask(made, made.main, "Hello.");
    expect(attachReactionLines(made.db, asked.turnId, [])).toBe(true);
    expect(toContents(listStoredMessages(made.db, made.main)).at(-1)?.text).toBe("Hello.");
    expect(attachReactionLines(made.db, asked.turnId, ["The user reacted star to message m-1."])).toBe(true);
    expect(toContents(listStoredMessages(made.db, made.main)).at(-1)?.text).toBe("Hello.\n\n[reactions]\nThe user reacted star to message m-1.");
    expect(attachReactionLines(made.db, "no-such-turn", ["The user reacted star to message m-1."])).toBe(false);
  });
});

describe("skillsSection", () => {
  it("cuts a long description and keeps a short one", () => {
    const long = `Start. ${"word ".repeat(200)}`;
    const text = skillsSection([
      { name: "long", description: long },
      { name: "short", description: "Commands a bot\ncan run." },
    ]).text;
    const lines = text.split("\n");
    expect(lines[0]).toBe("# Skills");
    expect(lines[1]?.startsWith("- `long`: Start. word word")).toBe(true);
    expect(lines[1]?.endsWith("…")).toBe(true);
    expect(lines[1]).not.toContain(" …");
    expect((lines[1] ?? "").length).toBeLessThanOrEqual("- `long`: ".length + SKILL_LINE_CHARS);
    expect(lines[2]).toBe("- `short`: Commands a bot can run.");
  });
});
