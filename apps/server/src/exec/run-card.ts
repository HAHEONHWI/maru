import { randomUUID } from "node:crypto";
import { EXEC_INTERACTIVE_TIMEOUT_DEFAULT_S } from "@chaeyn/maru-protocol";
import { writeAudit } from "../approvals/audit.js";
import { markRunExec, writeRunOutcome } from "../conversations/run-card.js";
import { deviceCommandArgv, presentOutput } from "../conversations/run-command.js";
import { withTransaction } from "../db/database.js";
import { sendConversation, type LoopHost } from "../loop/engine.js";
import { MethodError } from "../protocol/errors.js";
import { redactStoredText } from "../tools/redact.js";
import { requireExecDevice, runInPane, type ExecServices } from "./device-exec.js";

export type DeviceRunHost = LoopHost & ExecServices;

export interface DeviceRunCard {
  readonly id: string;
  readonly conversation: string;
  readonly command: string;
}

/**
 * Run on a device card: the command starts in a terminal on that device, the card shows the
 * terminal, and when the command ends its exit code and the tail of the terminal, with what the
 * person typed hidden, arrive as the person's next message. The card's approval id names the terminal.
 */
export async function runCardOnDevice(host: DeviceRunHost, card: DeviceRunCard, deviceId: string): Promise<void> {
  let exitCode = 1;
  let output: string;
  try {
    const device = requireExecDevice(host.db, deviceId);
    const request = {
      exec: card.id,
      command: deviceCommandArgv(card.command),
      cwd: null,
      timeoutMs: EXEC_INTERACTIVE_TIMEOUT_DEFAULT_S * 1000,
      stdinFrom: null,
    };
    const result = await runInPane(host, device, request, () => {
      withTransaction(host.db, () => {
        markRunExec(host.db, card.id, card.id, host.now().toISOString());
      });
      host.hub.flush();
    });
    exitCode = result.exitCode;
    output = presentOutput(result.stdout, result.stderr);
    audit(host, card, deviceId, `exit ${String(exitCode)}`);
  } catch (error) {
    output = `Could not run the command: ${error instanceof Error ? error.message : "it failed"}`;
    audit(host, card, deviceId, error instanceof MethodError ? `error ${error.code}` : "error internal");
  }
  try {
    sendConversation(host, { conversation: card.conversation, id: randomUUID(), text: output });
  } catch {
    // The command already ran. The card still locks below.
  }
  const outcome = exitCode === 0 ? { by: "ran" as const, exitCode } : { by: "failed" as const, exitCode };
  withTransaction(host.db, () => {
    writeRunOutcome(host.db, card.id, outcome, host.now().toISOString());
  });
  host.hub.flush();
}

function audit(host: DeviceRunHost, card: DeviceRunCard, deviceId: string, outcome: string): void {
  const command = redactStoredText(card.command).slice(0, 200);
  writeAudit(host.db, host.now().toISOString(), `approval:${card.id}`, "device.exec", `${deviceId} ${command} ${outcome}`);
}
