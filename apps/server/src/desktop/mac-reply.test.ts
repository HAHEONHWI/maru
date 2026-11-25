import { describe, expect, it } from "vitest";
import { parseAgentReply, parseAsideReply } from "./mac-reply.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("mac replies", () => {
  it("returns a snapshot tree without clipboard text", () => {
    const reply = parseAgentReply(
      "snapshot",
      JSON.stringify({ ok: true, data: { tree: "Finder row", clipboard: "secret-phrase" } }),
      0,
    );
    expect(reply.text).toBe("Finder row");
    expect(reply.text).not.toContain("secret-phrase");
  });

  it("keeps screenshot bytes off the text", () => {
    const reply = parseAgentReply(
      "screenshot",
      JSON.stringify({ ok: true, data: { data: PNG, scale_factor: 2 } }),
      0,
    );
    expect(reply.text).not.toContain(PNG);
    expect(reply.imageBase64).toBe(PNG);
    expect(reply.scale).toBe(2);
  });

  it("drops Aside stdout that does not confirm incognito", () => {
    const reply = parseAsideReply("<html>secret-page</html>\n");
    expect(reply.ok).toBe(false);
    expect(reply.text).toBe("Aside did not confirm an incognito window.");
    expect(reply.text).not.toContain("secret-page");
  });
});
