import { describe, expect, it } from "vitest";
import { mcpText, parseAsideReply, parseCuaReply } from "./mac-reply.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("mac replies", () => {
  it("returns a snapshot tree without clipboard text", () => {
    const reply = parseCuaReply(
      "snapshot",
      JSON.stringify({ tree_markdown: "Finder row", clipboard: "secret-phrase" }),
      0,
    );
    expect(reply.text).toBe("Finder row");
    expect(reply.text).not.toContain("secret-phrase");
  });

  it("renders element tokens without private fields", () => {
    const reply = parseCuaReply(
      "snapshot",
      JSON.stringify({ elements: [{ element_token: "s1:2", role: "button", label: "OK", clipboard: "secret-phrase" }] }),
      0,
    );
    expect(reply.text).toBe("s1:2 button OK");
    expect(reply.text).not.toContain("secret-phrase");
  });

  it("keeps screenshot bytes off the text", () => {
    const reply = parseCuaReply(
      "screenshot",
      JSON.stringify({ scale_factor: 2, screenshot_base64: PNG, clipboard: "secret-phrase" }),
      0,
    );
    expect(reply.text).not.toContain(PNG);
    expect(reply.text).not.toContain("secret-phrase");
    expect(reply.imageBase64).toBe(PNG);
    expect(reply.scale).toBe(2);
  });

  it("drops Aside stdout that does not confirm incognito", () => {
    const reply = parseAsideReply("<html>secret-page</html>\n");
    expect(reply.ok).toBe(false);
    expect(reply.text).toBe("Aside did not confirm an incognito window.");
    expect(reply.text).not.toContain("secret-page");
  });

  it("reads an MCP text block that confirms incognito", () => {
    const text = mcpText({
      content: [{ type: "text", text: JSON.stringify({ history: "incognito", ok: true, tree: "Finder row" }) }],
    });
    const reply = parseAsideReply(text);
    expect(reply.ok).toBe(true);
    expect(reply.text).toBe("Finder row");
  });
});
