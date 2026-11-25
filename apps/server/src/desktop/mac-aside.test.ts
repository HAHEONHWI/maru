import { describe, expect, it } from "vitest";
import { ASIDE_TARGET, asideResult, chooseAsideTool, type AsideTool } from "./mac-aside.js";

const repl: AsideTool = {
  name: "repl",
  inputSchema: {
    type: "object",
    properties: { code: { type: "string" }, incognito: { type: "boolean" } },
  },
};

describe("Aside MCP choice", () => {
  it("maps a tool onto the same name and sets incognito", () => {
    const choice = chooseAsideTool("snapshot", { app: "Finder" }, [tool("snapshot"), tool("click"), repl]);
    expect(choice).toEqual({ kind: "direct", name: "snapshot", arguments: { app: "Finder", incognito: true } });
    const click = chooseAsideTool("click", { x: 1, y: 2 }, [tool("click")]);
    expect(click).toEqual({ kind: "direct", name: "click", arguments: { x: 1, y: 2, incognito: true } });
  });

  it("builds an incognito repl script and does not pass computer-use", () => {
    const choice = chooseAsideTool("snapshot", { url: "https://example.com" }, [repl]);
    expect(choice.kind).toBe("repl");
    if (choice.kind !== "repl") return;
    expect(choice.field).toBe("code");
    expect(choice.arguments["incognito"]).toBe(true);
    const script = choice.arguments["code"];
    expect(typeof script).toBe("string");
    expect(script).toContain("incognito: true");
    expect(script).toContain("https://example.com");
    expect(script).not.toContain("--computer-use");
    expect(script).not.toContain("save-sessions");
    expect(ASIDE_TARGET).toEqual({ transport: "stdio", command: "aside", args: ["mcp"], cwd: null });
  });

  it("refuses Finder when repl is the only tool", () => {
    const choice = chooseAsideTool("snapshot", { app: "Finder" }, [repl]);
    expect(choice).toEqual({ kind: "refuse", text: "Aside MCP has no tool for this desktop action." });
  });

  it("refuses a tool schema that cannot carry incognito", () => {
    const strict: AsideTool = {
      name: "click",
      inputSchema: { type: "object", properties: { x: { type: "number" } }, additionalProperties: false },
    };
    const choice = chooseAsideTool("click", { x: 1, y: 2 }, [strict]);
    expect(choice.kind).toBe("refuse");
    if (choice.kind === "refuse") expect(choice.text).toContain("no-history");
  });

  it("drops MCP text that does not confirm incognito", () => {
    const reply = asideResult("snapshot", { content: [{ type: "text", text: "<html>secret-page</html>" }] });
    expect(reply.ok).toBe(false);
    expect(reply.text).not.toContain("secret-page");
  });
});

function tool(name: string): AsideTool {
  return {
    name,
    inputSchema: { type: "object", properties: { incognito: { type: "boolean" } } },
  };
}
