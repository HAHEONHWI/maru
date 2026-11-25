import { describe, expect, it } from "vitest";
import { EXCHANGE_CAP_REASON, formatBotMessageResult } from "./exchange-cap.js";

describe("formatBotMessageResult", () => {
  it("prints the exchange limit when no turn starts", () => {
    expect(formatBotMessageResult({ message: "msg-1", turn: null, reason: EXCHANGE_CAP_REASON })).toBe(
      `${EXCHANGE_CAP_REASON}\n`,
    );
    expect(formatBotMessageResult({ message: "msg-1", turn: null })).toBe(`${EXCHANGE_CAP_REASON}\n`);
  });

  it("prints the message and the turn when a turn starts", () => {
    expect(formatBotMessageResult({ message: "msg-1", turn: "turn-1" })).toBe("msg-1 turn-1\n");
  });
});
