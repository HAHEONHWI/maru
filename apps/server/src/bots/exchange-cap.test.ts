import { describe, expect, it } from "vitest";
import { EXCHANGE_CAP_REASON, formatBotMessageResult } from "./exchange-cap.js";

describe("formatBotMessageResult", () => {
  it("prints a refusal with its reason", () => {
    expect(
      formatBotMessageResult({ message: "msg-1", turn: null, state: "refused", reason: EXCHANGE_CAP_REASON }),
    ).toBe(`refused: ${EXCHANGE_CAP_REASON}\n`);
    expect(formatBotMessageResult({ message: "msg-1", turn: null, state: "refused" })).toBe(
      `refused: ${EXCHANGE_CAP_REASON}\n`,
    );
  });

  it("prints the turn when it started", () => {
    expect(formatBotMessageResult({ message: "msg-1", turn: "turn-1", state: "started" })).toBe("started (turn turn-1)\n");
  });

  it("prints the place in line when it waits", () => {
    expect(
      formatBotMessageResult({ message: "msg-1", turn: "turn-2", state: "queued", position: 2, behind: "turn-1" }),
    ).toBe("queued (position 2, behind turn-1)\n");
  });
});
