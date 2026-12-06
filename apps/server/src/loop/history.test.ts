import { afterEach, describe, expect, it } from "vitest";
import { listStoredMessages } from "../conversations/messages.js";
import { attachReactionLines } from "../conversations/reactions.js";
import { removeTempDirs } from "../db/temp-database.test-util.js";
import { attachRecall } from "../memory/attach.js";
import { RECALL_HEADER } from "../memory/recall.js";
import { ask, BOT, openWorld, say, type World } from "../memory/world.test-util.js";
import { toContents } from "./context.js";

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
