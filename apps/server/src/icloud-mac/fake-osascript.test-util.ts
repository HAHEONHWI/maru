import type { CommandRunner } from "../desktop/runner.js";

export interface Ran {
  readonly command: string;
  readonly args: readonly string[];
  readonly request: Record<string, unknown>;
}

/** A fake osascript: reads the request in front of the script and answers like the helper. */
export function fakeOsascript(ran: Ran[], answers: Record<string, unknown> = {}): CommandRunner {
  return (command, args, stdin) => {
    const match = /^var REQUEST = (.*);\n/.exec(stdin ?? "");
    const request = JSON.parse(match?.[1] ?? "null") as Record<string, unknown>;
    ran.push({ command, args, request });
    const op = String(request.op);
    const answer =
      answers[op] ??
      (op === "access"
        ? { ok: true, result: { calendar: "granted", reminders: "granted", contacts: "granted", mail: request.prompt ? "granted" : "unknown" } }
        : { ok: true, result: { op } });
    return Promise.resolve({ code: 0, stdout: `${JSON.stringify(answer)}\n`, stderr: "" });
  };
}
