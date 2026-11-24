import { describe, expect, it } from "vitest";
import type { ArtifactListEntry } from "@chaeyn/maru-protocol";
import { formatArtifacts, parseArtifactArgs } from "./artifact.js";
import { parseArgs, USAGE } from "./run.js";

const entry = (name: string, sender: ArtifactListEntry["sender"]): ArtifactListEntry => ({
  media: "media-1",
  name,
  type: "text/html",
  size: 12,
  conversation: "conv-main",
  message: "msg-1",
  sender,
  time: "2026-01-02T03:04:05.000Z",
});

describe("maru artifact ls", () => {
  it("parses the list flags", () => {
    expect(parseArgs(["artifact", "ls"])).toEqual({ command: "artifact", artifact: { action: "ls" } });
    expect(parseArgs(["artifact", "ls", "--conversation", "conv-main", "--bot", "bot-1"])).toEqual({
      command: "artifact",
      artifact: { action: "ls", conversation: "conv-main", bot: "bot-1" },
    });
    expect(parseArtifactArgs(["ls", "--conversation=conv-main"])).toEqual({
      action: "ls",
      conversation: "conv-main",
    });
    expect(() => parseArgs(["artifact"])).toThrow(/maru artifact ls/);
    expect(() => parseArgs(["artifact", "ls", "--limit", "1"])).toThrow(/unknown option/);
    expect(() => parseArgs(["artifact", "ls", "--bot"])).toThrow(/needs a value/);
    expect(() => parseArgs(["artifact", "ls", "--bot", "bot-1", "--bot", "bot-2"])).toThrow(/twice/);
  });

  it("prints one artifact per line and an empty line when there are none", () => {
    expect(formatArtifacts([])).toBe("no artifacts\n");
    expect(formatArtifacts([entry("report.html", { kind: "bot", id: "bot-1" })])).toBe(
      "report.html  text/html  12  conv-main  msg-1  bot bot-1  2026-01-02T03:04:05.000Z\n",
    );
    expect(formatArtifacts([entry("a\nb.html", { kind: "user" })])).toBe(
      "a b.html  text/html  12  conv-main  msg-1  user  2026-01-02T03:04:05.000Z\n",
    );
    expect(USAGE).toContain("artifact ls [--conversation <id>] [--bot <id>]");
  });
});
