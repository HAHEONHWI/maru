import { describe, expect, it } from "vitest";
import { planMacTool } from "./mac-plan.js";

describe("mac tool plans", () => {
  it("snapshots Finder headless and passes the app", () => {
    const plan = planMacTool("snapshot", { app: "Finder" }, false);
    expect(plan.kind).toBe("run");
    if (plan.kind !== "run") return;
    expect(plan.argv.command).toBe("agent-desktop");
    expect(plan.argv.args).toEqual(["snapshot", "-i", "--app", "Finder"]);
    expect(plan.argv.args).not.toContain("--headed");
  });

  it("puts Hangul on stdin for a ref type", () => {
    const plan = planMacTool("act", { action: "type", ref: "e3", text: "한글" }, false);
    expect(plan.kind).toBe("run");
    if (plan.kind !== "run") return;
    expect(plan.argv.args).toContain("--stdin");
    expect(plan.argv.args.join(" ")).not.toContain("한글");
    expect(plan.argv.stdin).toBe("한글");
    expect(plan.argv.args[0]).toBe("type");
  });

  it("uses headed pointer actions and a headless ref click", () => {
    const click = planMacTool("click", { x: 10, y: 20 }, false);
    const drag = planMacTool("drag", { x: 1, y: 2, x2: 3, y2: 4 }, false);
    const scroll = planMacTool("scroll", { x: 8, y: 9, dy: -3 }, false);
    const ref = planMacTool("act", { action: "click", ref: "@snap:e1" }, false);
    expect(argv(click)).toEqual(["--headed", "mouse-click", "--xy", "10,20"]);
    expect(argv(drag)).toEqual(["--headed", "drag", "--from-xy", "1,2", "--to-xy", "3,4"]);
    expect(argv(scroll)).toEqual(["--headed", "mouse-wheel", "--x", "8", "--y", "9", "--dy", "-3"]);
    expect(argv(ref)).toEqual(["click", "@snap:e1"]);
    expect(argv(ref)).not.toContain("--headed");
  });

  it("opens an incognito Aside window for a browser url", () => {
    const plan = planMacTool("snapshot", { url: "https://example.com" }, true);
    expect(plan.kind).toBe("run");
    if (plan.kind !== "run") return;
    expect(plan.argv.command).toBe("aside");
    expect(plan.argv.args[0]).toBe("repl");
    expect(plan.argv.args).toHaveLength(2);
    const script = plan.argv.args[1] ?? "";
    expect(script).toContain("incognito: true");
    expect(script).toContain("https://example.com");
    expect(script).not.toContain("--computer-use");
    expect(script).not.toContain("save-sessions");
  });

  it("keeps Finder on agent-desktop when Aside is on", () => {
    const plan = planMacTool("snapshot", { app: "Finder" }, true);
    expect(plan.kind).toBe("run");
    if (plan.kind !== "run") return;
    expect(plan.argv.command).toBe("agent-desktop");
  });

  it("refuses host shell and file copy", () => {
    expect(planMacTool("shell", { command: "ls" }, false).kind).toBe("refuse");
    expect(planMacTool("file_put", {}, false).kind).toBe("refuse");
    expect(planMacTool("file_get", {}, true).kind).toBe("refuse");
    const shell = planMacTool("shell", { command: "ls" }, false);
    if (shell.kind === "refuse") expect(shell.text).toContain("not on this Mac");
  });

  it("refuses a non-http browser url", () => {
    const plan = planMacTool("snapshot", { url: "javascript:alert(1)" }, true);
    expect(plan.kind).toBe("refuse");
  });
});

function argv(plan: ReturnType<typeof planMacTool>): readonly string[] {
  return plan.kind === "run" ? plan.argv.args : [];
}
