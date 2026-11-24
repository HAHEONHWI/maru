import { describe, expect, it } from "vitest";
import { effectFor, type EffectSource } from "./effect.js";

function source(overrides: Partial<EffectSource> = {}): EffectSource {
  return {
    name: "search",
    userEffect: null,
    pluginEffect: null,
    trustReadOnly: false,
    readOnlyHint: false,
    destructiveHint: false,
    ...overrides,
  };
}

describe("effectFor", () => {
  it("lets the user effect win over the plugin effect", () => {
    expect(
      effectFor(
        source({
          name: "sendComment",
          userEffect: "read",
          pluginEffect: "send",
          destructiveHint: true,
          readOnlyHint: true,
          trustReadOnly: true,
        }),
      ),
    ).toBe("read");
  });

  it("lets the plugin effect win over the tool name", () => {
    expect(
      effectFor(
        source({
          name: "deletePage",
          pluginEffect: "write",
          destructiveHint: true,
        }),
      ),
    ).toBe("write");
  });

  it("lets the tool name win over a destructive hint", () => {
    expect(effectFor(source({ name: "send_comment", destructiveHint: true, readOnlyHint: true, trustReadOnly: true }))).toBe(
      "send",
    );
    expect(effectFor(source({ name: "sendComment", destructiveHint: true }))).toBe("send");
    expect(effectFor(source({ name: "delete_page", readOnlyHint: true, trustReadOnly: true }))).toBe("irreversible");
    expect(effectFor(source({ name: "deletePage" }))).toBe("irreversible");
    expect(effectFor(source({ name: "publishPage" }))).toBe("irreversible");
    expect(effectFor(source({ name: "shareFile" }))).toBe("irreversible");
    expect(effectFor(source({ name: "inviteUser" }))).toBe("irreversible");
  });

  it("lets a destructive hint win over a read-only hint", () => {
    expect(effectFor(source({ destructiveHint: true, readOnlyHint: true, trustReadOnly: true }))).toBe("irreversible");
  });

  it("ignores a read-only hint when trust is off", () => {
    expect(effectFor(source({ readOnlyHint: true, trustReadOnly: false }))).toBe("write");
  });

  it("uses a read-only hint when trust is on", () => {
    expect(effectFor(source({ readOnlyHint: true, trustReadOnly: true }))).toBe("read");
  });

  it("is write when nothing earlier matches", () => {
    expect(effectFor(source())).toBe("write");
  });
});
