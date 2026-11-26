import { describe, expect, it } from "vitest";
import { redactDeviceText } from "./redact.js";

describe("redactDeviceText", () => {
  it("drops a whole key block, not only its first line", () => {
    const key = ["-----BEGIN PRIVATE KEY-----", "MIGTAgEAMBMGByqGSM49", "AgEGCCqGSM49AwEHBHkw", "-----END PRIVATE KEY-----"].join("\n");
    const text = redactDeviceText(`before\n${key}\nafter\n`);
    expect(text).toBe("before\n[redacted]\nafter\n");
  });

  it("drops a key block that was cut before its end", () => {
    expect(redactDeviceText("-----BEGIN EC PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49")).toBe("[redacted]");
  });

  it("masks token shapes and lines that name a secret", () => {
    const text = redactDeviceText(`id ghp_${"a".repeat(30)} ok\npassword = hunter-two\nplain line\n`);
    expect(text).toBe("id [redacted] ok\n[redacted]\nplain line\n");
  });

  it("masks the piped value whole and line by line", () => {
    const piped = "first-piped-line\nsecond-piped-line\n";
    expect(redactDeviceText("got first-piped-line here\nsecond-piped-line\n", [piped])).toBe("got [redacted] here\n[redacted]\n");
    expect(redactDeviceText(`echo:${piped}`, [piped])).toBe("echo:[redacted]\n");
  });

  it("leaves a short piped value alone", () => {
    expect(redactDeviceText("yes or no", ["yes"])).toBe("yes or no");
  });

  it("masks a piped value that was cut off at the end of the text", () => {
    const piped = `piped-secret-value-${"x".repeat(80)}`;
    const cut = piped.slice(0, 40);
    expect(redactDeviceText(`before ${cut}`, [piped])).toBe("before [redacted]");
    expect(redactDeviceText(`before ${cut}`, [piped])).not.toContain("piped-secret");
  });
});
