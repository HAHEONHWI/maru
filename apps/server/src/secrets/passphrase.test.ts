import { describe, expect, it } from "vitest";
import { passphraseFromText } from "./passphrase.js";

describe("passphrase text", () => {
  it("reads one line and refuses a second", () => {
    expect(passphraseFromText("test-passphrase\n")).toBe("test-passphrase");
    expect(passphraseFromText("test-passphrase\r\n")).toBe("test-passphrase");
    expect(() => passphraseFromText("one\ntwo\n")).toThrow(/one line/);
  });
});
