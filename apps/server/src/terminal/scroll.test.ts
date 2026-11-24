import { describe, expect, it } from "vitest";
import type { Tmux } from "@chaeyn/maru-runner";
import { scrollViewer, type Source } from "./attach.js";

function sourceWith(alternate: boolean): {
  readonly source: Source;
  readonly calls: string[][];
} {
  const calls: string[][] = [];
  const tmux = ((args: readonly string[]) => {
    calls.push([...args]);
    return Promise.resolve({
      ok: true,
      stdout: args[0] === "display-message" ? (alternate ? "1\n" : "0\n") : "",
      stderr: "",
    });
  }) as unknown as Tmux;
  return { source: { tmux, ptyCommand: (args) => ["tmux", [...args]] }, calls };
}

describe("scrollViewer", () => {
  it("scrolls back through the viewer's history in copy mode, which ends at the bottom", async () => {
    const { source, calls } = sourceWith(false);
    await scrollViewer(source, "maru-view-1", -3, "watch");
    await scrollViewer(source, "maru-view-1", 2, "watch");
    expect(calls.filter((args) => args[0] !== "display-message")).toEqual([
      ["copy-mode", "-e", "-t", "=maru-view-1:"],
      ["send-keys", "-t", "=maru-view-1:", "-X", "-N", "3", "scroll-up"],
      ["send-keys", "-t", "=maru-view-1:", "-X", "-N", "2", "scroll-down"],
    ]);
  });

  it("sends arrow keys to a program on the alternate screen, and only in control", async () => {
    const watching = sourceWith(true);
    await scrollViewer(watching.source, "maru-view-1", -4, "watch");
    expect(
      watching.calls.filter((args) => args[0] !== "display-message"),
    ).toEqual([]);

    const controlling = sourceWith(true);
    await scrollViewer(controlling.source, "maru-view-1", -4, "control");
    expect(
      controlling.calls.filter((args) => args[0] !== "display-message"),
    ).toEqual([["send-keys", "-t", "=maru-view-1:", "-N", "4", "Up"]]);
  });
});
