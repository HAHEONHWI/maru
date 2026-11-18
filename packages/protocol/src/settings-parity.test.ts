import { describe, expect, it } from "vitest";
import { MARU_COMMANDS, missingSettingsCommands, SETTINGS_METHODS } from "./settings-parity.js";

describe("settings parity", () => {
  it("every settings method has a maru command", () => {
    expect(missingSettingsCommands(SETTINGS_METHODS, MARU_COMMANDS)).toEqual([]);
  });

  it("names a settings method that has no command", () => {
    expect(
      missingSettingsCommands(
        ["settings.update", "bot.update"],
        [{ command: "maru settings set", method: "settings.update" }],
      ),
    ).toEqual(["bot.update"]);
  });
});
