import { describe, expect, it } from "vitest";
import { chooseTaskTool, planTask, taskResult } from "./mac-task.js";

describe("desktop task", () => {
  it("plans a task and refuses a missing task or a non-http url", () => {
    expect(planTask({ task: "open settings" })).toEqual({ kind: "run", prompt: "open settings" });
    expect(planTask({ task: "open settings", url: "https://example.com/settings" })).toEqual({
      kind: "run",
      prompt: "open settings\n\nStart at https://example.com/settings",
    });
    expect(planTask({ task: "  " }).kind).toBe("refuse");
    expect(planTask({ task: "open settings", url: "file:///etc/passwd" }).kind).toBe("refuse");
  });

  it("picks Aside's task tool and redacts the report", () => {
    expect(
      chooseTaskTool([
        { name: "repl", inputSchema: { type: "object", properties: { code: { type: "string" } } } },
        {
          name: "exec",
          inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
        },
      ]),
    ).toEqual({ name: "exec", field: "prompt" });
    expect(chooseTaskTool([{ name: "repl", inputSchema: {} }])).toBeNull();

    const token = `ghp_${"c".repeat(30)}`;
    const result = taskResult({ content: [{ type: "text", text: `opened the page ${token}` }] });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("opened the page");
    expect(result.text).not.toContain(token);
    expect(result.text).toContain("[redacted]");
  });
});
