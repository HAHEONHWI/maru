import { describe, expect, it } from "vitest";
import { parseGuide, parsePermissions, permissionText } from "./mac-permissions.js";

describe("mac permissions", () => {
  it("keeps permission states and drops other status fields", () => {
    const stdout = JSON.stringify({
      data: {
        permissions: { accessibility: "granted", screen_recording: "denied" },
        clipboard: "secret-phrase",
      },
    });
    const parsed = parsePermissions(stdout);
    expect(parsed).toEqual({ accessibility: "granted", screenRecording: "denied" });
    expect(JSON.stringify(parsed)).not.toContain("secret-phrase");
    expect(permissionText(parsed)).toContain("cua-driver permissions grant");
  });

  it("reads top-level booleans without copying unrelated fields", () => {
    const parsed = parsePermissions(JSON.stringify({ accessibility: true, screenRecording: false, clipboard: "secret-phrase" }));
    expect(parsed).toEqual({ accessibility: "granted", screenRecording: "denied" });
    expect(JSON.stringify(parsed)).not.toContain("secret-phrase");
  });

  it("reads a guide result without returning the raw payload", () => {
    expect(parseGuide(JSON.stringify({ guide: "started", clipboard: "secret-phrase" }))).toBe("permissions guide started");
    expect(parseGuide(JSON.stringify({ data: { guide: "already_running", clipboard: "secret-phrase" } }))).toBe(
      "permissions guide already_running",
    );
  });
});
