import { describe, expect, it } from "vitest";
import { ANOTHER_BOT, botMessageName } from "./bot-name.js";

const UUID = "f4b979ba-4c21-4b6e-8a10-111111111111";

describe("botMessageName", () => {
  it("uses the sender bot's name", () => {
    expect(botMessageName("Field Notes")).toBe("Field Notes");
    expect(botMessageName("  Brief  ")).toBe("Brief");
  });

  it("does not use a UUID or a session key", () => {
    expect(botMessageName(UUID)).toBe(ANOTHER_BOT);
    expect(botMessageName(`agent:${UUID}:main`)).toBe(ANOTHER_BOT);
    expect(botMessageName("")).toBe(ANOTHER_BOT);
    expect(botMessageName("   ")).toBe(ANOTHER_BOT);
  });
});
