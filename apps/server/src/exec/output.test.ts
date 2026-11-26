import { describe, expect, it } from "vitest";
import { hideTyped, presentResult, tailOf, TRIMMED, TYPED, typedLines } from "./output.js";

describe("exec output", () => {
  it("keeps the tail of long output after a trim marker", () => {
    expect(tailOf("short", 10)).toBe("short");
    expect(tailOf("0123456789abcdef", 6)).toBe(`${TRIMMED}abcdef`);
  });

  it("reads typed lines the way a terminal does: Backspace edits, Enter ends a line, escapes drop", () => {
    expect(typedLines("s3cx\u007fret\rnext\n")).toEqual(["s3cret", "next", ""]);
    expect(typedLines("\u001b[Aup\r")).toEqual(["up", ""]);
  });

  it("hides every typed line of three or more characters, and leaves short answers", () => {
    const shown = "Paste: test-secret-value\nread test-secret-value\nContinue? y\n";
    expect(hideTyped(shown, "test-secret-value\ry\r")).toBe(`Paste: ${TYPED}\nread ${TYPED}\nContinue? y\n`);
  });

  it("redacts secret-looking lines and trims each stream", () => {
    const result = presentResult({ exitCode: 0, stdout: "ok\ntoken=abc123\n", stderr: "warning\n" });
    expect(result).toEqual({ exitCode: 0, stdout: "ok\n[redacted]\n", stderr: "warning\n" });
  });
});
