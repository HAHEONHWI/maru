import { describe, expect, it } from "vitest";
import { UsageError } from "../daemon/errors.js";
import { parseVaultArgs } from "./vault.js";

describe("maru vault", () => {
  it("prints the status with no arguments and resolves a relative folder for use", () => {
    expect(parseVaultArgs([])).toEqual({ action: "status" });
    expect(parseVaultArgs(["use", "notes", "--init-git"], "/home/test-box")).toEqual({
      action: "use",
      path: "/home/test-box/notes",
      initGit: true,
    });
    expect(parseVaultArgs(["use", "/vaults/test-box"])).toEqual({ action: "use", path: "/vaults/test-box", initGit: false });
  });

  it("refuses a missing folder and unknown options", () => {
    expect(() => parseVaultArgs(["use"])).toThrow(UsageError);
    expect(() => parseVaultArgs(["use", "a", "--force"])).toThrow(UsageError);
    expect(() => parseVaultArgs(["open"])).toThrow(UsageError);
  });
});
