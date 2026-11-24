import { describe, expect, it } from "vitest";
import { run } from "../cli/run.js";
import {
  COMMAND_TOO_LONG,
  NEEDS_RUN,
  NOT_MARU,
  ONE_LINE,
  RUN_OUTPUT_MAX,
  UNMATCHED_QUOTE,
  commandArgv,
  presentOutput,
  prepareRun,
  runBindingOf,
  runText,
} from "./run-command.js";

const COMMAND = 'maru profile write --text "Likes tea"';

describe("run command", () => {
  it("keeps a quoted argument as one token and binds the exact command", () => {
    expect(commandArgv(COMMAND)).toEqual(["maru", "profile", "write", "--text", "Likes tea"]);
    const prepared = prepareRun(`  ${COMMAND}  `, "  Save a preference  ");
    expect(prepared.command).toBe(COMMAND);
    expect(prepared.reason).toBe("Save a preference");
    expect(prepared.binding).toBe(runBindingOf(COMMAND));
    expect(prepared.binding).toMatch(/^[0-9a-f]{64}$/);
    expect(runBindingOf("maru profile read")).not.toBe(prepared.binding);
    expect(runText(prepared.reason, prepared.command)).toBe(`Save a preference\n\n${COMMAND}`);
  });

  it("refuses a command that is not maru, a shell metacharacter, or an unmatched quote", () => {
    expect(() => commandArgv("echo hi")).toThrow(NOT_MARU);
    expect(() => commandArgv("maru profile write --text hi; rm")).toThrow(NOT_MARU);
    expect(() => commandArgv('maru profile write --text "Likes tea')).toThrow(UNMATCHED_QUOTE);
    expect(() => commandArgv(`maru ${"x".repeat(5000)}`)).toThrow(COMMAND_TOO_LONG);
    expect(() => prepareRun(COMMAND, "two\nlines")).toThrow(ONE_LINE);
    expect(() => prepareRun(COMMAND, "   ")).toThrow(NEEDS_RUN);
  });

  it("redacts a secret line and trims long output", () => {
    expect(presentOutput("wrote profile\n", "")).toBe("wrote profile");
    expect(presentOutput("", "token=abc\n")).toBe("[redacted]");
    expect(presentOutput("", "")).toBe("(no output)");
    const long = `${"a".repeat(RUN_OUTPUT_MAX + 25)}\n`;
    expect(presentOutput(long, "")).toBe(`${"a".repeat(RUN_OUTPUT_MAX)}… trimmed`);
  });
});

describe("maru ask --run", () => {
  it("refuses a non-maru command before posting", async () => {
    const refused = await run(["ask", "--run", "echo hi", "print it"], { env: {} });
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain(NOT_MARU);

    const shell = await run(["ask", "--run", "maru profile write --text hi; rm", "tidy"], { env: {} });
    expect(shell.exitCode).toBe(2);
    expect(shell.stderr).toContain(NOT_MARU);

    const quote = await run(["ask", "--run", 'maru profile write --text "Likes tea', "save"], { env: {} });
    expect(quote.stderr).toContain(UNMATCHED_QUOTE);

    const missing = await run(["ask", "--run", COMMAND], { env: {} });
    expect(missing.stderr).toContain(NEEDS_RUN);

    const mixed = await run(["ask", "--run", COMMAND, "--option", "Yes", "save"], { env: {} });
    expect(mixed.stderr).toContain("cannot be combined with --option");
  });
});
