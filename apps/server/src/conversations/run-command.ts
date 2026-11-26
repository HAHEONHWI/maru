import { RUN_COMMAND_MAX, RUN_REASON_MAX } from "@chaeyn/maru-protocol";
import { approvalBinding } from "../permissions/canonical.js";
import { redactStoredText } from "../tools/redact.js";

export const RUN_OUTPUT_MAX = 4000;

export const NOT_MARU = "only a maru command can be posted on a run card";
export const NOT_PROGRAM = "a run command is one program and its arguments, with no shell operators";
export const NEEDS_RUN = "maru ask --run needs a command and a one-line reason";
export const ONE_LINE = "a reason is one line";
export const UNMATCHED_QUOTE = "a run command has an unmatched quote";
export const COMMAND_TOO_LONG = `a run command is at most ${String(RUN_COMMAND_MAX)} characters`;
export const REASON_TOO_LONG = `a reason is at most ${String(RUN_REASON_MAX)} characters`;

const SHELL = /[|&;<>`$\\\r\n]/;

export class RunCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunCommandError";
  }
}

export interface PreparedRun {
  readonly command: string;
  readonly reason: string;
  readonly binding: string;
}

/** The exact command string, checked and trimmed at the ends. Internal spaces stay. */
export function checkedCommand(command: string): string {
  const trimmed = command.trim();
  if (trimmed.length === 0) throw new RunCommandError(NOT_MARU);
  if (trimmed.length > RUN_COMMAND_MAX) throw new RunCommandError(COMMAND_TOO_LONG);
  if (SHELL.test(trimmed)) throw new RunCommandError(NOT_MARU);
  const argv = tokenize(trimmed);
  if (argv.length < 2 || argv[0] !== "maru") throw new RunCommandError(NOT_MARU);
  return trimmed;
}

/** A command for a device card: any program and its arguments, with no shell operators. */
export function checkedDeviceCommand(command: string): string {
  const trimmed = command.trim();
  if (trimmed.length === 0) throw new RunCommandError(NOT_PROGRAM);
  if (trimmed.length > RUN_COMMAND_MAX) throw new RunCommandError(COMMAND_TOO_LONG);
  if (SHELL.test(trimmed)) throw new RunCommandError(NOT_PROGRAM);
  if (tokenize(trimmed).length === 0) throw new RunCommandError(NOT_PROGRAM);
  return trimmed;
}

/** The argv of a device card's command. */
export function deviceCommandArgv(command: string): string[] {
  return tokenize(checkedDeviceCommand(command));
}

/** Argv for `run()`, including the leading `maru`. The caller drops that token. */
export function commandArgv(command: string): string[] {
  return tokenize(checkedCommand(command));
}

export function checkedReason(reason: string): string {
  if (reason.includes("\n") || reason.includes("\r")) throw new RunCommandError(ONE_LINE);
  const line = reason.trim();
  if (line.length === 0) throw new RunCommandError(NEEDS_RUN);
  if (line.length > RUN_REASON_MAX) throw new RunCommandError(REASON_TOO_LONG);
  return line;
}

/** The hash a card binds. A device card binds its device too, so Run cannot move it to another one. */
export function runBindingOf(command: string, device?: string): string {
  const args = device === undefined ? { command } : { command, device };
  return approvalBinding({ address: "maru", tool: "run", arguments: args });
}

export function prepareRun(command: string, reason: string, device?: string): PreparedRun {
  const checked = device === undefined ? checkedCommand(command) : checkedDeviceCommand(command);
  return { command: checked, reason: checkedReason(reason), binding: runBindingOf(checked, device) };
}

/** Plain text an older client shows in place of the card. */
export function runText(reason: string, command: string): string {
  return `${reason}\n\n${command}`;
}

/** Trimmed command output with secret lines replaced, short enough to post. */
export function presentOutput(stdout: string, stderr: string): string {
  const combined = stdout.length === 0 ? stderr : stderr.length === 0 ? stdout : `${stdout}\n${stderr}`;
  const redacted = redactStoredText(combined).trim();
  if (redacted.length === 0) return "(no output)";
  if (redacted.length <= RUN_OUTPUT_MAX) return redacted;
  return `${redacted.slice(0, RUN_OUTPUT_MAX)}… trimmed`;
}

function tokenize(command: string): string[] {
  const argv: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let quoted = false;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index] ?? "";
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (current.length > 0 || quoted) {
        argv.push(current);
        current = "";
        quoted = false;
      }
      continue;
    }
    current += char;
  }
  if (quote !== null) throw new RunCommandError(UNMATCHED_QUOTE);
  if (current.length > 0 || quoted) argv.push(current);
  return argv;
}
