import type { DatabaseSync } from "node:sqlite";
import { MethodError } from "../protocol/errors.js";
import type { TerminalGrant } from "../terminal/tickets.js";
import { findExec, noteTyped } from "./registry.js";

/**
 * The terminal of a command that waits for the person. Only a person opens it: a bot never sees
 * the screen or types into it. What is typed is kept until the command ends, to hide it from the output.
 */
export function execGrant(
  db: DatabaseSync,
  callerIsBot: boolean,
  id: string,
  mode: TerminalGrant["mode"],
  actor: string,
): TerminalGrant {
  if (callerIsBot) throw new MethodError("forbidden", "a bot cannot open the terminal of a command the person answers");
  const live = findExec(db, id);
  if (live === null || live.tmux === null) throw new MethodError("not_found", "no command is waiting in a terminal under that id");
  return {
    mode,
    device: live.device,
    tmuxTarget: live.tmux,
    sshAlias: live.sshAlias,
    actor,
    joined: live.joined,
    typed: (text) => {
      noteTyped(db, id, text);
    },
  };
}
