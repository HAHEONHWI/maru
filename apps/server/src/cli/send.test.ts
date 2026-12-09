import { describe, expect, it } from "vitest";
import { parseSendArgs } from "./send.js";

describe("maru send arguments", () => {
  it("tells a plain post from a progress line", () => {
    expect(parseSendArgs(["Two", "meetings"])).toEqual({ text: "Two meetings", post: "message" });
    expect(parseSendArgs(["--progress", "Reading", "mail"])).toEqual({ text: "Reading mail", post: "progress" });
    expect(parseSendArgs(["--quiet"])).toEqual({ text: "", post: "quiet" });
  });

  it("sends a file with no text as the file alone", () => {
    expect(parseSendArgs(["--file", "out/sheet.pdf"])).toEqual({ text: "", post: "file", file: "out/sheet.pdf" });
    expect(parseSendArgs(["--file", "sheet.pdf", "Week", "two"])).toEqual({ text: "Week two", post: "file", file: "sheet.pdf" });
  });
});
